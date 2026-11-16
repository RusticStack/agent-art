// Export additions for nature assets: a vertex weight written as COLOR_0 and read back; JPEG
// base colour and ORM maps at a stated quality, smaller than PNG and read back sound; the material
// name stated apart from the asset's; double-sided when asked; old calls unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { encodeJPEG } from "../../../src/core3d/backends/jpeg.ts";
import { decodeJPEG } from "../../../src/base/jpeg.js";
import { texturedAsset } from "./glbshapes.ts";

const a = texturedAsset(256);

/** The glb's JSON chunk. */
const jsonOf = (glb: Uint8Array) => {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const n = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
};

test("a vertex weight from a point is written as _SWAY and read back with its range", () => {
  const out = writeGlb(a as never, {
    name: "sway",
    colour: { from: [0, 0, 0], radius: [0, 0.05] },
  });
  assert.ok(out.facts.colour);
  const back = readGlb(out.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  assert.deepEqual(back.facts.colour, out.facts.colour);
  assert.ok(back.facts.colour!.min >= 0 && back.facts.colour!.max <= 1);
  assert.ok(back.facts.colour!.max > back.facts.colour!.min);
  assert.match(
    out.reply,
    /note: vertex weight: distance from \[0, 0, 0\], 0 at 0 m to 1 at 0\.05 m, written as _SWAY/,
  );
});

test("the sway weight leaves the base colour alone: no COLOR_0, one float per vertex", () => {
  const out = writeGlb(a as never, {
    name: "sway",
    colour: { from: [0, 0, 0], radius: [0, 0.05] },
  });
  const j = jsonOf(out.glb);
  for (const m of j.meshes)
    for (const p of m.primitives) {
      // a viewer multiplies the base colour by COLOR_0: it must not be there
      assert.equal(p.attributes.COLOR_0, undefined);
      const acc = j.accessors[p.attributes._SWAY];
      assert.equal(acc.type, "SCALAR");
      assert.equal(acc.componentType, 5126);
      assert.equal(acc.count, j.accessors[p.attributes.POSITION].count);
    }
});

test("the sway weight goes only on the sets named in `on`", () => {
  const two = [
    { ...a, material: "bark", set: "stem" },
    { ...a, material: "leaves", set: "leaves" },
  ];
  const out = writeGlb(two as never, {
    name: "tree",
    colour: { from: [0, 0, 0], radius: [0, 0.05], on: ["leaves"] },
  });
  const j = jsonOf(out.glb);
  const by = new Map<string, boolean>();
  for (const m of j.meshes)
    for (const p of m.primitives)
      by.set(j.materials[p.material].name, p.attributes._SWAY !== undefined);
  assert.equal(by.get("bark"), false);
  assert.equal(by.get("leaves"), true);
  assert.match(out.reply, /on leaves only/);
  assert.equal(readGlb(out.glb).problems.length, 0);
});

test("JPEG maps at a stated quality are smaller and read back sound", () => {
  // noisy maps (bark-like): where PNG is large
  const maps = {
    ...a.maps,
    baseColor: a.maps.baseColor.slice(),
    metallicRoughness: a.maps.metallicRoughness.slice(),
  };
  let s = 7;
  for (const m of [maps.baseColor, maps.metallicRoughness])
    for (let i = 0; i < m.length; i++)
      if (i % 4 !== 3) {
        s = (s * 1103515245 + 12345) >>> 0;
        m[i] = (m[i] + ((s >>> 24) % 40)) & 255;
      }
  const noisy = { ...a, maps };
  const png = writeGlb(noisy as never, { name: "box" });
  const jpg = writeGlb(noisy as never, {
    name: "box",
    maps: { base: "jpeg", orm: "jpeg", quality: 80 },
  });
  assert.ok(
    jpg.glb.byteLength < png.glb.byteLength,
    `${jpg.glb.byteLength} vs ${png.glb.byteLength}`,
  );
  const back = readGlb(jpg.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  assert.match(
    jpg.reply,
    /maps compressed: base_colour, occlusion_roughness_metallic as JPEG at quality 80/,
  );
  // the default writes PNG as before
  assert.doesNotMatch(png.reply, /maps compressed/);
});

test("the material name is stated apart from the asset's; double-sided on request", () => {
  const out = writeGlb(a as never, {
    name: "giant_trunk_a",
    material: "giant_bark",
    doubleSided: true,
  });
  const back = readGlb(out.glb);
  const opaque = back.facts.materials.find((m) => m.kind === "opaque")!;
  assert.equal(opaque.name, "giant_bark");
  assert.match(out.reply, /double-sided/);
  const set = writeGlb(
    [
      { ...a, set: "a", material: "planks" },
      { ...a, set: "b", material: "rope" },
    ] as never,
    { name: "hut" },
  );
  const names = readGlb(set.glb)
    .facts.materials.filter((m) => m.kind === "opaque")
    .map((m) => m.name);
  assert.deepEqual(names, ["planks", "rope"]);
});

test("the JPEG encoder round-trips within a few levels at quality 90", () => {
  const w = 24,
    h = 17;
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = (i % w) * 8;
    px[i * 4 + 1] = 90;
    px[i * 4 + 2] = 160;
    px[i * 4 + 3] = 255;
  }
  const d = decodeJPEG(encodeJPEG(w, h, px, 90));
  assert.equal(d.width, w);
  let e = 0;
  for (let i = 0; i < px.length; i++)
    if (i % 4 !== 3) e = Math.max(e, Math.abs(d.data[i] - px[i]));
  assert.ok(e <= 24, `largest error ${e}`);
});
