// N5 scene helpers (not product code): format conversions for a look-only scene in work\.
// - groundGlb: a crafted ground mesh written with a baked tile material that repeats (planar UVs in
//   metres over the tile size, REPEAT sampler), as the game lays a terrain material.
// - placeGlb: kit files placed many times (a glTF instance per placement: the file's meshes and
//   textures stored once, a node copy per placement), optionally one variant node of a file.
// No shape or texel is made here.
import fs from "node:fs";
import path from "node:path";

type V3 = [number, number, number];

function glbParts(file: string) {
  const g = new Uint8Array(fs.readFileSync(file));
  const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
  const jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(g.subarray(20, 20 + jl)));
  const bin = g.subarray(
    20 + jl + 8,
    20 + jl + 8 + dv.getUint32(20 + jl, true),
  );
  return { j, bin };
}

function writeOut(J: any, bins: Uint8Array[], out: string) {
  let binLen = 0;
  const offs: number[] = [];
  const chunks: Uint8Array[] = [];
  for (const b of bins) {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      binLen += pad;
    }
    offs.push(binLen);
    chunks.push(b);
    binLen += b.length;
  }
  J.buffers = [{ byteLength: binLen }];
  const js = new TextEncoder().encode(JSON.stringify(J));
  const jp = new Uint8Array(Math.ceil(js.length / 4) * 4).fill(0x20);
  jp.set(js);
  const bp = Math.ceil(binLen / 4) * 4;
  const o = new Uint8Array(12 + 8 + jp.length + 8 + bp);
  const dv = new DataView(o.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, o.length, true);
  dv.setUint32(12, jp.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  o.set(jp, 20);
  dv.setUint32(20 + jp.length, bp, true);
  dv.setUint32(24 + jp.length, 0x004e4942, true);
  let at = 28 + jp.length;
  for (const c of chunks) {
    o.set(c, at);
    at += c.length;
  }
  fs.writeFileSync(out, o);
  return offs;
}

/** The ground mesh (toolset frame, metres) with a repeating tile material: base, normal, ORM PNGs. */
export function groundGlb(
  m: { positions: ArrayLike<number>; triangles: ArrayLike<number> },
  maps: { base: Buffer; normal: Buffer; orm: Buffer },
  tile: number,
  out: string,
) {
  const nT = m.triangles.length / 3;
  const P = new Float32Array(nT * 9),
    N = new Float32Array(nT * 9),
    UV = new Float32Array(nT * 6);
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < nT; t++) {
    const v = [0, 1, 2].map((k) => m.triangles[t * 3 + k]);
    const p = v.map((i) => [
      m.positions[i * 3],
      m.positions[i * 3 + 1],
      m.positions[i * 3 + 2],
    ]);
    const e1 = [0, 1, 2].map((k) => p[1][k] - p[0][k]),
      e2 = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    let n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = n.map((x) => x / l);
    for (let k = 0; k < 3; k++) {
      for (let c = 0; c < 3; c++) {
        P[t * 9 + k * 3 + c] = p[k][c];
        N[t * 9 + k * 3 + c] = n[c];
        lo[c] = Math.min(lo[c], p[k][c]);
        hi[c] = Math.max(hi[c], p[k][c]);
      }
      UV[t * 6 + k * 2] = p[k][0] / tile;
      UV[t * 6 + k * 2 + 1] = p[k][2] / tile;
    }
  }
  const bins = [
    new Uint8Array(P.buffer),
    new Uint8Array(N.buffer),
    new Uint8Array(UV.buffer),
    maps.base,
    maps.normal,
    maps.orm,
  ];
  const J: any = {
    asset: { version: "2.0", generator: "n5 ground" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "ground", mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: "litter_rust",
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicRoughnessTexture: { index: 2 },
          metallicFactor: 1,
          roughnessFactor: 1,
        },
        normalTexture: { index: 1 },
        occlusionTexture: { index: 2 },
      },
    ],
    samplers: [
      { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
    ],
    images: [
      { bufferView: 3, mimeType: "image/png" },
      { bufferView: 4, mimeType: "image/png" },
      { bufferView: 5, mimeType: "image/png" },
    ],
    textures: [0, 1, 2].map((i) => ({ source: i, sampler: 0 })),
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: nT * 3,
        type: "VEC3",
        min: lo,
        max: hi,
      },
      { bufferView: 1, componentType: 5126, count: nT * 3, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: nT * 3, type: "VEC2" },
    ],
    bufferViews: [],
  };
  // offsets are known only after padding: write twice (first to learn them)
  const lens = bins.map((b) => b.length);
  let off = 0;
  J.bufferViews = lens.map((len) => {
    const pad = (4 - (off % 4)) % 4;
    off += pad;
    const v = { buffer: 0, byteOffset: off, byteLength: len };
    off += len;
    return v;
  });
  writeOut(J, bins, out);
  return out;
}

export interface Placement {
  file: string;
  /** One node of the file by name (a variant); default the whole scene. */
  node?: string;
  at: V3;
  turn?: number;
  scale?: number;
}

/** Kit files placed as instances: each file's data stored once, a node copy per placement. */
export function placeGlb(parts: Placement[], out: string) {
  const J: any = {
    asset: { version: "2.0", generator: "n5 scene" },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [],
    accessors: [],
    bufferViews: [],
  };
  const bins: Uint8Array[] = [];
  let binLen = 0;
  const loaded = new Map<string, { j: any; o: any }>();
  const load = (file: string) => {
    let L = loaded.get(file);
    if (L) return L;
    const { j, bin } = glbParts(file);
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) {
      bins.push(new Uint8Array(pad));
      binLen += pad;
    }
    const base = binLen;
    bins.push(bin);
    binLen += bin.length;
    const o = {
      m: J.meshes.length,
      mat: J.materials.length,
      t: J.textures.length,
      i: J.images.length,
      s: J.samplers.length,
      a: J.accessors.length,
      v: J.bufferViews.length,
    };
    for (const v of j.bufferViews ?? [])
      J.bufferViews.push({
        ...v,
        buffer: 0,
        byteOffset: (v.byteOffset ?? 0) + base,
      });
    for (const a of j.accessors ?? [])
      J.accessors.push({ ...a, bufferView: a.bufferView + o.v });
    for (const im of j.images ?? [])
      J.images.push({ ...im, bufferView: im.bufferView + o.v });
    for (const s of j.samplers ?? []) J.samplers.push(s);
    for (const t of j.textures ?? [])
      J.textures.push({
        ...t,
        source: t.source + o.i,
        ...(t.sampler !== undefined ? { sampler: t.sampler + o.s } : {}),
      });
    const tex = (x: any) => (x ? { ...x, index: x.index + o.t } : x);
    for (const m of j.materials ?? []) {
      const pbr = m.pbrMetallicRoughness ?? {};
      J.materials.push({
        ...m,
        pbrMetallicRoughness: {
          ...pbr,
          ...(pbr.baseColorTexture
            ? { baseColorTexture: tex(pbr.baseColorTexture) }
            : {}),
          ...(pbr.metallicRoughnessTexture
            ? { metallicRoughnessTexture: tex(pbr.metallicRoughnessTexture) }
            : {}),
        },
        ...(m.normalTexture ? { normalTexture: tex(m.normalTexture) } : {}),
        ...(m.occlusionTexture
          ? { occlusionTexture: tex(m.occlusionTexture) }
          : {}),
        ...(m.emissiveTexture
          ? { emissiveTexture: tex(m.emissiveTexture) }
          : {}),
      });
    }
    for (const m of j.meshes ?? [])
      J.meshes.push({
        ...m,
        primitives: m.primitives.map((pr: any) => ({
          ...pr,
          attributes: Object.fromEntries(
            Object.entries(pr.attributes).map(([k, v]) => [
              k,
              (v as number) + o.a,
            ]),
          ),
          ...(pr.indices !== undefined ? { indices: pr.indices + o.a } : {}),
          ...(pr.material !== undefined
            ? { material: pr.material + o.mat }
            : {}),
        })),
      });
    L = { j, o };
    loaded.set(file, L);
    return L;
  };
  /** A copy of node `n` of a file and its children (meshes shared). */
  const copy = (j: any, o: any, n: number): number => {
    const src = j.nodes[n];
    const kids = (src.children ?? []).map((c: number) => copy(j, o, c));
    const idx = J.nodes.length;
    J.nodes.push({
      ...src,
      ...(src.mesh !== undefined ? { mesh: src.mesh + o.m } : {}),
      ...(kids.length ? { children: kids } : { children: undefined }),
    });
    return idx;
  };
  let missing = 0;
  for (const p of parts) {
    const { j, o } = load(p.file);
    let roots: number[];
    if (p.node) {
      const k = j.nodes.findIndex((n: any) => n.name === p.node);
      if (k < 0) {
        missing++;
        continue;
      }
      // the variant node without its own translation (its pivot is the origin)
      roots = [k];
    } else roots = j.scenes[j.scene ?? 0].nodes;
    const kids = roots.map((r) => copy(j, o, r));
    if (p.node) for (const k of kids) delete J.nodes[k].translation;
    const tr = p.turn ?? 0,
      s = p.scale ?? 1;
    const holder = J.nodes.length;
    J.nodes.push({
      name: path.basename(p.file),
      translation: p.at,
      rotation: [0, Math.sin(tr / 2), 0, Math.cos(tr / 2)],
      scale: [s, s, s],
      children: kids,
    });
    J.scenes[0].nodes.push(holder);
  }
  for (const k of ["textures", "images", "samplers"])
    if (!J[k].length) delete J[k];
  writeOut(J, bins, out);
  return { out, files: loaded.size, placed: parts.length - missing, missing };
}
