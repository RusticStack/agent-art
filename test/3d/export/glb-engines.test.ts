// The .glb as an engine importer reads it (checked against glTFast 6.9.1 on URP 17): a clear coat
// is KHR_materials_clearcoat on the material of its triangles, occlusion sits in R of the ORM map
// with roughness in G and metal in B, every image is either sRGB colour or linear data (never
// both), TANGENT has one w of +-1 per triangle, and the reply names what glTFast does not read.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareGlbFacts,
  readGlb,
  writeGlb,
} from "../../../src/core3d/backends/gltf.ts";
import { decodePNG } from "../../../src/base/png.js";
import { validateGLB } from "../../../src/gltfcheck.js";
import type { Assignment } from "../../../src/core3d/surface/materials.ts";
import { ASSET, ASSIGN, texturedAsset } from "./glbshapes.ts";

/** The binary chunk of a .glb. */
function binOf(glb: Uint8Array): Buffer {
  const b = Buffer.from(glb.buffer, glb.byteOffset, glb.byteLength);
  const jl = b.readUInt32LE(12);
  const at = 20 + jl;
  return b.subarray(at + 8, at + 8 + b.readUInt32LE(at));
}

function imageOf(json: any, bin: Buffer, texture: number) {
  const bv =
    json.bufferViews[json.images[json.textures[texture].source].bufferView];
  return decodePNG(
    bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength),
  );
}

const COATED: Assignment[] = ASSIGN.map((a) =>
  a.id === "pin"
    ? { ...a, material: "painted_metal" }
    : a.id === "lamp"
      ? {
          ...a,
          material: { from: "emissive_screen", clearcoat: { factor: 1 } },
        }
      : a,
);

test("glb engines: a clear coat is KHR_materials_clearcoat on its own material, and reads back", () => {
  const a = texturedAsset(256, ASSET, undefined, COATED);
  const r = writeGlb(a, { name: "kit" });
  const { json, facts, problems } = readGlb(r.glb);
  assert.deepEqual(problems, []);
  const v = validateGLB(r.glb);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(compareGlbFacts(r.facts, facts), []);
  assert.ok(json.extensionsUsed.includes("KHR_materials_clearcoat"));
  const byName = new Map<string, any>(
    json.materials.map((m: any) => [m.name, m]),
  );
  // opaque paint stays one material; the coated pin gets its own, the same maps
  const plain = byName.get("kit")!;
  const coat = byName.get("kit_coat")!;
  assert.equal(plain.extensions, undefined);
  assert.deepEqual(coat.extensions.KHR_materials_clearcoat, {
    clearcoatFactor: 0.3,
    clearcoatRoughnessFactor: 0.3,
  });
  assert.deepEqual(coat.pbrMetallicRoughness, plain.pbrMetallicRoughness);
  assert.deepEqual(coat.occlusionTexture, plain.occlusionTexture);
  // the emissive lamp keeps its strength and gains the coat (the look's default roughness)
  const lamp = json.materials.find((m: any) => m.extras?.kind === "emissive");
  assert.deepEqual(lamp.extensions.KHR_materials_clearcoat, {
    clearcoatFactor: 1,
    clearcoatRoughnessFactor: 0.05,
  });
  assert.equal(
    lamp.extensions.KHR_materials_emissive_strength.emissiveStrength,
    2,
  );
  const tri = Object.fromEntries(
    facts.materials.map((m) => [m.name, [m.triangles, m.clearcoat]]),
  );
  assert.deepEqual(tri.kit, [12, undefined]); // the plate
  assert.deepEqual(tri.kit_coat, [12, 0.3]); // the pin
  assert.match(r.reply, /kit_coat \(opaque, clear coat 0\.3; 12 triangles\)/);
  assert.match(r.reply, /emissive: map at strength 2, clear coat 1;/);
  assert.match(
    r.reply,
    /note: clear coat written as KHR_materials_clearcoat for painted_metal, emissive_screen: glTFast on URP reads its factor and roughness \(no coat normal\), UnityGLTF reads it on PBRGraph, Godot 4 does not import it/,
  );
  assert.doesNotMatch(r.reply, /clear coat not written/);
});

test("glb engines: without a coat nothing changes, and the emissive strength note names glTFast", () => {
  const r = writeGlb(texturedAsset(), { name: "kit" });
  const { json } = readGlb(r.glb);
  assert.ok(!json.extensionsUsed.includes("KHR_materials_clearcoat"));
  assert.ok(json.materials.every((m: any) => !m.name.endsWith("_coat")));
  assert.equal(json.meshes[0].primitives.length, 3);
  assert.doesNotMatch(r.reply, /clear coat/);
  assert.match(
    r.reply,
    /note: emissive strength is KHR_materials_emissive_strength: Godot and UnityGLTF read it, glTFast does not/,
  );
});

test("glb engines: occlusion in R of the ORM map, roughness G, metal B; colour and data images apart; TANGENT w per triangle", () => {
  const a = texturedAsset(256, ASSET, undefined, ASSIGN, { rays: 16 });
  const r = writeGlb(a, { name: "kit" });
  const { json } = readGlb(r.glb);
  const bin = binOf(r.glb);
  const srgb = new Set<number>();
  const linear = new Set<number>();
  const src = (t: { index: number } | undefined, to: Set<number>) =>
    t && to.add(json.textures[t.index].source);
  for (const m of json.materials) {
    src(m.pbrMetallicRoughness.baseColorTexture, srgb);
    src(m.emissiveTexture, srgb);
    src(m.pbrMetallicRoughness.metallicRoughnessTexture, linear);
    src(m.occlusionTexture, linear);
    src(m.normalTexture, linear);
    // occlusion and metallic-roughness are one packed texture, no repack for URP Lit's G
    assert.equal(
      m.occlusionTexture.index,
      m.pbrMetallicRoughness.metallicRoughnessTexture.index,
    );
    assert.equal(m.occlusionTexture.texCoord ?? 0, 0);
  }
  for (const i of srgb)
    assert.ok(!linear.has(i), `image ${i} is colour and data`);
  // the packed map as written: R is the bake's occlusion, G roughness, B metal
  const orm = imageOf(
    json,
    bin,
    json.materials[0].pbrMetallicRoughness.metallicRoughnessTexture.index,
  );
  const px = a.maps.metallicRoughness;
  assert.equal(orm.width, a.maps.size);
  assert.deepEqual(Buffer.from(orm.data), Buffer.from(px));
  let shaded = 0,
    metal = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] < 200 && px[i + 3]) shaded++;
    if (px[i + 2] === 255) metal++;
  }
  assert.ok(shaded > 20, `${shaded} occluded texels in R`);
  assert.ok(metal > 20, `${metal} bare-metal texels in B`);
  // tangents: unit xyz, w is +-1 and the same over each triangle
  for (const p of json.meshes[0].primitives) {
    const acc = json.accessors[p.attributes.TANGENT];
    assert.equal(acc.type, "VEC4");
    const bv = json.bufferViews[acc.bufferView];
    const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const t = new Float32Array(
      bin.buffer.slice(
        bin.byteOffset + off,
        bin.byteOffset + off + acc.count * 16,
      ),
    );
    let idx: ArrayLike<number> = Array.from({ length: acc.count }, (_, i) => i);
    if (p.indices !== undefined) {
      const ia = json.accessors[p.indices];
      const ib = json.bufferViews[ia.bufferView];
      const io = (ib.byteOffset ?? 0) + (ia.byteOffset ?? 0);
      const raw = bin.buffer.slice(
        bin.byteOffset + io,
        bin.byteOffset + io + ia.count * (ia.componentType === 5125 ? 4 : 2),
      );
      idx =
        ia.componentType === 5125 ? new Uint32Array(raw) : new Uint16Array(raw);
    }
    for (let k = 0; k < idx.length; k += 3) {
      const w = t[idx[k] * 4 + 3];
      assert.equal(Math.abs(w), 1);
      assert.equal(t[idx[k + 1] * 4 + 3], w);
      assert.equal(t[idx[k + 2] * 4 + 3], w);
    }
  }
});
