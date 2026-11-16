// The textured glb export: one call writes a valid glTF 2 binary from a surface pass (a primitive
// per material kind, embedded PNG maps, LINEAR mip samplers, tangents, metres with Y up), the
// reply gives its numbers and warnings, and the reader loads it back with the same numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compareGlbFacts,
  readGlb,
  writeGlb,
} from "../../../src/core3d/backends/gltf.ts";
import { ASSET, texturedAsset } from "./glbshapes.ts";

test("glb: one merged mesh, a primitive per material kind, PNG maps, LINEAR mip samplers, reply with numbers", () => {
  const a = texturedAsset();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "glb-"));
  const file = path.join(dir, "asset.glb");
  // 256 texels over 80 mm: about 1.9 texels per mm, so the floor is set under it
  const r = writeGlb(a, { name: "kit", file, texelFloor: 1 });
  assert.equal(fs.statSync(file).size, r.glb.byteLength);
  const f = r.facts;
  assert.equal(f.triangles, 48); // four boxes of 12
  assert.equal(f.nodes.length, 1);
  assert.equal(f.nodes[0].name, "kit");
  assert.deepEqual(f.materials.map((m) => m.kind).sort(), [
    "emissive",
    "glass",
    "opaque",
  ]);
  assert.deepEqual(
    f.textures.map((t) => [t.name, t.width]),
    [
      ["base_colour", 256],
      ["occlusion_roughness_metallic", 256],
      ["normal", 256],
      ["emissive", 256],
    ],
  );
  assert.deepEqual(f.samplers, [{ mag: 9729, min: 9987 }]);
  assert.deepEqual(f.box_mm, {
    min: [-40, 0, -25],
    max: [40, 26, 25],
    size: [80, 26, 50],
  });
  assert.equal(f.openEdges, 0);
  // the json: one mesh, the root node, tangents, axes stated
  const { json } = readGlb(r.glb);
  assert.equal(json.meshes.length, 1);
  assert.equal(json.meshes[0].primitives.length, 3);
  for (const p of json.meshes[0].primitives)
    assert.deepEqual(Object.keys(p.attributes).sort(), [
      "NORMAL",
      "POSITION",
      "TANGENT",
      "TEXCOORD_0",
    ]);
  assert.deepEqual(json.asset.extras, {
    units: "metres",
    up: "+Y",
    front: "+Z",
    left: "+X",
  });
  // the reply: most important fact first, numbers with units
  assert.match(
    r.reply,
    /^glb .*asset\.glb: \d+\.\d\d MB, 48 triangles, \d+ vertices, 3 materials, 4 textures; no warnings/,
  );
  assert.match(r.reply, /box 80 x 26 x 50 mm/);
  assert.match(r.reply, /Y up, front \+Z, left \+X/);
  assert.match(r.reply, /tangents written/);
});

test("glb: separate nodes by body or by named groups, each at its box centre", () => {
  const a = texturedAsset();
  const byBody = writeGlb(a, { name: "kit", nodes: "bodies" });
  assert.deepEqual(
    byBody.facts.nodes.map((n) => [n.name, n.triangles]),
    [
      ["plate", 12],
      ["pin", 12],
      ["pane", 12],
      ["lamp", 12],
    ],
  );
  const pin = byBody.facts.nodes[1];
  assert.deepEqual(
    pin.translation.map((v) => Math.round(v * 1e4) / 1e4),
    [-0.025, 0.011, 0],
  );
  assert.equal(byBody.facts.box_mm.size.join(","), "80,26,50");
  const groups = writeGlb(a, {
    name: "kit",
    nodes: [{ name: "bolt", bodies: ["pin"] }],
  });
  assert.deepEqual(
    groups.facts.nodes.map((n) => n.name),
    ["bolt", "kit"],
  );
  assert.match(
    groups.reply,
    /bodies in no group went to node "kit": plate, pane, lamp/,
  );
  const back = readGlb(groups.glb);
  assert.deepEqual(back.problems, []);
  const root = back.json.nodes.find((n: { children?: number[] }) => n.children);
  assert.equal(root.children.length, 2);
  assert.throws(
    () => writeGlb(a, { nodes: [{ name: "x", bodies: ["nope"] }] }),
    /names body "nope", which the mesh does not have; bodies: plate, pin, pane, lamp/,
  );
});

test("glb: the reader checks the structure and gives back the writer's numbers", () => {
  const a = texturedAsset();
  for (const nodes of ["merged", "bodies"] as const) {
    const r = writeGlb(a, { name: "kit", nodes });
    const back = readGlb(r.glb);
    assert.deepEqual(back.problems, []);
    assert.deepEqual(compareGlbFacts(r.facts, back.facts), []);
    assert.match(back.reply, /^glb read: sound; .* 48 triangles/);
  }
  // a broken file: an index out of range and bounds that lie
  const r = writeGlb(a, { name: "kit" });
  const bad = Uint8Array.from(r.glb);
  const dv = new DataView(bad.buffer);
  const jsLen = dv.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(bad.subarray(20, 20 + jsLen)),
  );
  const idxAcc = json.accessors[json.meshes[0].primitives[0].indices];
  const view = json.bufferViews[idxAcc.bufferView];
  const binStart = 20 + jsLen + 8;
  dv.setUint16(binStart + view.byteOffset, 60000, true);
  const back = readGlb(bad);
  assert.ok(
    back.problems.some((p) => /indices out of range/.test(p)),
    back.problems.join("; "),
  );
  assert.throws(() => readGlb(bad.subarray(0, 10)), /too short/);
});

test("glb: glass exports with alpha blend and its tint; an emissive material as the emissive map with its strength", () => {
  const a = texturedAsset();
  const r = writeGlb(a, { name: "kit" });
  const { json, facts } = readGlb(r.glb);
  const glass = json.materials.find(
    (m: { alphaMode?: string }) => m.alphaMode === "BLEND",
  );
  assert.ok(glass, "a glass material");
  assert.equal(glass.doubleSided, true);
  assert.equal(glass.pbrMetallicRoughness.baseColorFactor[3], 0.28);
  assert.equal(
    glass.extensions.KHR_materials_transmission.transmissionFactor,
    0.9,
  );
  const gf = facts.materials.find((m) => m.kind === "glass")!;
  assert.equal(gf.tint, "#a0d8f0");
  assert.equal(gf.triangles, 12);
  const em = json.materials.find(
    (m: { extras?: { kind: string } }) => m.extras?.kind === "emissive",
  );
  assert.deepEqual(em.emissiveFactor, [1, 1, 1]);
  assert.equal(
    em.extensions.KHR_materials_emissive_strength.emissiveStrength,
    2,
  );
  assert.ok(json.extensionsUsed.includes("KHR_materials_emissive_strength"));
  assert.ok(json.extensionsUsed.includes("KHR_materials_transmission"));
  // the emissive map is lit where the lamp is: the lamp's UVs sample a cyan texel
  const S = a.maps.size;
  let lit = 0;
  for (let i = 0; i < S * S; i++)
    if (a.maps.emissive[i * 4 + 2] > 200 && a.maps.emissive[i * 4] < 100) lit++;
  assert.ok(lit > 20, `${lit} cyan emissive texels`);
  assert.match(
    r.reply,
    /glass: alpha blend 0\.28, tint #a0d8f0, transmission 0\.9/,
  );
  assert.match(r.reply, /emissive: map at strength 2/);
});

test("glb: warnings for open edges, a body without unwrap, a missing normal map and a low texel density", () => {
  // the plate's top left open; no relief layer
  const a = texturedAsset(64, ASSET, "plate");
  // the pin's UVs collapsed to one point: as if it had no unwrap
  const T = a.mesh.triangles.length / 3;
  const uv = Float32Array.from(a.layout.uv);
  for (let t = 0; t < T; t++)
    if (a.mesh.regions[a.mesh.region[t]].name.startsWith("pin:"))
      uv.fill(0.001, t * 6, t * 6 + 6);
  const r = writeGlb(
    { ...a, layout: { ...a.layout, uv }, maps: { ...a.maps, normal: null } },
    { texelFloor: 4 },
  );
  assert.match(r.reply, /WARNING: 4 open edges/);
  assert.match(r.reply, /WARNING: body "pin" has no unwrap: its 12 triangles/);
  assert.match(r.reply, /WARNING: no normal map/);
  assert.match(
    r.reply,
    /WARNING: texel density \d+\.\d\d texels per mm .* under the floor of 4/,
  );
  const back = readGlb(r.glb);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(compareGlbFacts(r.facts, back.facts), []);
  assert.throws(
    () => writeGlb({ ...a, layout: { ...a.layout, uv: new Float32Array(6) } }),
    /the layout has 1 triangles of UVs, the mesh 46/,
  );
});
