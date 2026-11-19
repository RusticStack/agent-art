// A .glb with its own textures and materials on the CPU renderer: the file's maps, factors and a
// cut-out are read in Node (backends/gltf.ts glbLookMesh), and native threads and WASM agree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadKernels } from "../../../src/core3d/backends/kernels.ts";
import type { RasterKernels } from "../../../src/core3d/backends/kernels.ts";
import { glbLookMesh } from "../../../src/core3d/backends/gltf.ts";
import { cpuSheet, cpuUnsupported } from "../../../src/core3d/look/compose.ts";
import { forgetEnvironments } from "../../../src/core3d/look/envmap.ts";
import { decodePNG, encodePNG } from "../../../src/base/png.js";

process.env.AGENT_ART_HOME ??=
  "C:/dev-overflow/claude-tmp/B6b-render/test-home";

const f32 = (a: ArrayLike<number>) =>
  new Uint8Array(Float32Array.from(a).buffer);
const u32 = (a: ArrayLike<number>) =>
  new Uint8Array(Uint32Array.from(a).buffer);

function png(f: (x: number, y: number) => number[]): Uint8Array {
  const s = 32;
  const d = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) d.set(f(x, y), (y * s + x) * 4);
  return encodePNG(s, s, d);
}

/** Two quads side by side: a textured one (cut-out) and an untextured one. */
function glb(): Uint8Array {
  const bin: number[] = [];
  const views: object[] = [];
  const accessors: object[] = [];
  const add = (b: Uint8Array) => {
    while (bin.length % 4) bin.push(0);
    views.push({ buffer: 0, byteOffset: bin.length, byteLength: b.length });
    for (const x of b) bin.push(x);
    return views.length - 1;
  };
  const acc = (a: number[], type: string, n: number, extra = {}) => {
    accessors.push({
      bufferView: add(f32(a)),
      componentType: 5126,
      count: a.length / n,
      type,
      ...extra,
    });
    return accessors.length - 1;
  };
  const quad = (x0: number, mat: number) => {
    const P = [
      x0,
      0,
      0,
      x0 + 0.1,
      0,
      0,
      x0 + 0.1,
      0.1,
      0,
      x0,
      0,
      0,
      x0 + 0.1,
      0.1,
      0,
      x0,
      0.1,
      0,
    ];
    const U = [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0];
    const N = Array(6).fill([0, 0, 1]).flat();
    return {
      attributes: {
        POSITION: acc(P, "VEC3", 3, {
          min: [x0, 0, 0],
          max: [x0 + 0.1, 0.1, 0],
        }),
        NORMAL: acc(N, "VEC3", 3),
        TEXCOORD_0: acc(U, "VEC2", 2),
      },
      material: mat,
    };
  };
  const prims = [quad(-0.12, 0), quad(0.02, 1)];
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, rotation: [-0.3826834, 0, 0, 0.9238795] }],
    meshes: [{ primitives: prims }],
    accessors,
    bufferViews: views,
    images: [
      {
        bufferView: add(
          png((x, y) => [x * 8, 120, y * 8, (x >> 2) % 2 ? 255 : 0]),
        ),
        mimeType: "image/png",
      },
      {
        bufferView: add(
          png((x) => [200, x < 16 ? 230 : 60, x < 16 ? 0 : 255, 255]),
        ),
        mimeType: "image/png",
      },
    ],
    textures: [{ source: 0 }, { source: 1 }],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicRoughnessTexture: { index: 1 },
        },
        occlusionTexture: { index: 1 },
        alphaMode: "MASK",
      },
      {
        pbrMetallicRoughness: {
          baseColorFactor: [0.8, 0.1, 0.05, 1],
          metallicFactor: 0,
          roughnessFactor: 0.4,
        },
      },
    ],
    buffers: [{ byteLength: 0 }],
  };
  while (bin.length % 4) bin.push(0);
  json.buffers[0].byteLength = bin.length;
  const s = JSON.stringify(json);
  const js = new TextEncoder().encode(s + " ".repeat((4 - (s.length % 4)) % 4));
  const total = 28 + js.length + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(js, 20);
  dv.setUint32(20 + js.length, bin.length, true);
  dv.setUint32(24 + js.length, 0x004e4942, true);
  out.set(bin, 28 + js.length);
  return out;
}

function request() {
  const file = glb();
  const g = glbLookMesh(file);
  return {
    positions: f32(g.positions),
    indices: u32(g.indices),
    useColors: false,
    glb: file,
    textured: true,
    look: { shadows: true, ground: "#8d9196", dir: [-0.45, 0.8, 0.45] },
    scale: { mode: "fit" },
    focus: null,
    views: [
      { name: "front_left", az: 45, el: 30 },
      { name: "top", az: 0, el: 90 },
    ],
    tile: 96,
    band: 40,
    gap: 8,
    columns: 2,
  } as never;
}

test("glb surface: the file's maps and materials are read in Node", () => {
  const s = glbLookMesh(glb()).surface;
  assert.equal(s.uv.length, 4 * 6);
  assert.deepEqual([...s.matOf], [1, 1, 2, 2]);
  assert.equal(s.images.length, 2);
  assert.ok(
    s.normals && Math.abs(Math.abs(s.normals[1]) - 0.7071) < 1e-3,
    `normal turned with the node: ${s.normals?.slice(0, 3)}`,
  );
});

test("glb sheets: native threads and WASM give equal RGBA", (t) => {
  const nat = loadKernels("native");
  const wasm = loadKernels("wasm");
  if (
    typeof nat === "string" ||
    typeof wasm === "string" ||
    !nat.raster ||
    !wasm.raster
  ) {
    t.skip("native renderer not built");
    return;
  }
  const req = request();
  assert.equal(cpuUnsupported(req), null);
  const hash = (r: RasterKernels, threads: number) => {
    forgetEnvironments();
    return createHash("sha256")
      .update(decodePNG(Buffer.from(cpuSheet(req, r, { threads }).png)).data)
      .digest("hex");
  };
  const want = hash(wasm.raster, 1);
  for (const th of [1, 4, 24])
    assert.equal(hash(nat.raster, th), want, `${th} threads`);
});
