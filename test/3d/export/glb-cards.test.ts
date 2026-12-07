// Alpha cut-out cards in the export: their own node, mesh and material (MASK at the stated
// cut-off, single-sided), their own atlas, stated normals, COLOR_0 as a true colour and _SWAY;
// the file reads back sound; a call without cards is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { encodePng } from "../../../src/core3d/surface/tile/png.ts";
import { texturedAsset } from "./glbshapes.ts";

const a = texturedAsset(256);
const jsonOf = (glb: Uint8Array) => {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const n = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
};

// one card, two faces back to back, at 1 m up
const P = [0, 1, 0, 1, 1, 0, 1, 2, 0, 0, 2, 0];
const quad = [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2];
const T = quad.length;
const uv: number[] = [],
  nr: number[] = [],
  col: number[] = [],
  sw: number[] = [];
const uvOf = [
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];
for (const v of quad) {
  uv.push(...uvOf[v]);
  nr.push(0, 0.6, 0.8);
  col.push(0.5, 0.6, 0.4);
  sw.push(v > 1 ? 1 : 0);
}
const rgba = new Uint8Array(16 * 16 * 4).fill(200);
const cards = [
  {
    name: "conifer_sprays",
    mesh: { positions: Float64Array.from(P), triangles: Uint32Array.from(quad) },
    uv: Float32Array.from(uv),
    normals: Float32Array.from(nr),
    colours: Float32Array.from(col),
    sway: Float32Array.from(sw),
    base: encodePng(16, 16, 4, rgba),
    normal: encodePng(16, 16, 4, rgba),
    cutoff: 0.45,
  },
];

test("cards get their own node, a MASK material at the cut-off and their atlas", () => {
  const out = writeGlb(a as never, { name: "tree", cards });
  const j = jsonOf(out.glb);
  const m = j.materials.find((x: any) => x.name === "conifer_sprays");
  assert.ok(m);
  assert.equal(m.alphaMode, "MASK");
  assert.equal(m.alphaCutoff, 0.45);
  assert.notEqual(m.doubleSided, true);
  assert.ok(j.textures[m.pbrMetallicRoughness.baseColorTexture.index]);
  assert.ok(j.textures[m.normalTexture.index]);
  const node = j.nodes.find((n: any) => n.name === "conifer_sprays");
  assert.ok(node && node.mesh !== undefined);
  assert.ok(j.scenes[0].nodes.length === 1, "a root node holds the asset and the cards");
  const p = j.meshes[node.mesh].primitives[0];
  for (const k of ["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0", "_SWAY"])
    assert.ok(p.attributes[k] !== undefined, k);
  assert.equal(j.accessors[p.attributes.POSITION].count, T);
  assert.equal(out.facts.triangles, (a as any).mesh.triangles.length / 3 + T / 3);
  assert.match(out.reply, /cards "conifer_sprays": 4 triangles, alpha cut-out at 0.45/);
});

test("the file with cards reads back sound", () => {
  const out = writeGlb(a as never, { name: "tree", cards });
  const back = readGlb(out.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  assert.equal(back.facts.triangles, out.facts.triangles);
});

test("stated normals are written as given (turned with the file's axes)", () => {
  const out = writeGlb(a as never, { name: "tree", cards, axes: { forward: "-Z", up: "+Y" } });
  const j = jsonOf(out.glb);
  const node = j.nodes.find((n: any) => n.name === "conifer_sprays");
  const acc = j.accessors[j.meshes[node.mesh].primitives[0].attributes.NORMAL];
  const view = j.bufferViews[acc.bufferView];
  const dv = new DataView(out.glb.buffer, out.glb.byteOffset, out.glb.byteLength);
  const jl = dv.getUint32(12, true);
  const bin = 20 + jl + 8;
  const nz = dv.getFloat32(bin + (view.byteOffset ?? 0) + 8, true);
  // front -Z turns the asset half round: z flips
  assert.ok(Math.abs(nz + 0.8) < 1e-5, `normal z ${nz}`);
});

test("cards with corner arrays of the wrong length are refused with the counts", () => {
  assert.throws(
    () => writeGlb(a as never, { name: "tree", cards: [{ ...cards[0], uv: new Float32Array(3) }] }),
    /per triangle corner \(24 and 36 numbers\)/,
  );
});

test("without cards the file is as before", () => {
  const x = writeGlb(a as never, { name: "tree" });
  const j = jsonOf(x.glb);
  assert.ok(!j.materials.some((m: any) => m.alphaMode === "MASK"));
});
