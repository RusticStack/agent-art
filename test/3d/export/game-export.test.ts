// The export a game uses as it comes: stated smooth normals and their tangents, a stated origin and
// forward and up axes, nodes at their pivots with an axis and a motion, empties at named points,
// glass with its own small map so a lit mark stays lit, several map sets; the reader gives the same
// facts back, reads JPEG maps, and the reply warns about occlusion and material kinds a game
// would show wrong.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareGlbFacts,
  readGlb,
  writeGlb,
} from "../../../src/core3d/backends/gltf.ts";
import type { GlbOptions } from "../../../src/core3d/backends/gltf.ts";
import { decodePNG } from "../../../src/base/png.js";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { boxes } from "./glbshapes.ts";
import { BLOCK, DRUM, shadedSurface, SMOOTH_DRUM } from "./shadedshapes.ts";

const GAME: GlbOptions = {
  name: "kit",
  axes: { forward: "-Z", up: "+Y" },
  origin: "grip",
  nodes: [
    {
      name: "drum",
      bodies: ["drum"],
      pivot: DRUM.centre,
      axis: [1, 0, 0],
      motion: "turn",
    },
    {
      name: "slider",
      bodies: ["block"],
      pivot: [BLOCK.min[0], 0, 0],
      axis: [0, 0, 1],
      motion: "slide",
    },
  ],
  empties: [
    { name: "grip", at: [0, 0, -0.03] },
    { name: "muzzle", at: [0, 0.032, 0.05], axis: [0, 0, 1] },
    { name: "eject", at: [0.02, 0.04, 0] },
  ],
};

/** The binary chunk and json of a glb. */
function parts(glb: Uint8Array) {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsLen = dv.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(glb.subarray(20, 20 + jsLen)),
  );
  const bin = glb.subarray(20 + jsLen + 8);
  const f32 = (acc: number) => {
    const a = json.accessors[acc];
    const v = json.bufferViews[a.bufferView];
    const w = { VEC2: 2, VEC3: 3, VEC4: 4 }[a.type as string]!;
    return new Float32Array(
      bin.buffer.slice(
        bin.byteOffset + v.byteOffset,
        bin.byteOffset + v.byteOffset + a.count * w * 4,
      ),
    );
  };
  return { json, bin, f32 };
}

test("export: stated smooth normals and tangents written, origin and -Z forward, pivots, axes and empties; round trip equal", () => {
  const { low, r } = shadedSurface({ shading: SMOOTH_DRUM });
  const out = writeGlb({ mesh: low, ...r }, GAME);
  const f = out.facts;
  assert.equal(f.normals, "stated");
  assert.deepEqual(f.axes, { forward: "-Z", up: "+Y", left: "-X" });
  assert.match(
    f.origin!,
    /^grip \(\[0, 0, -0\.03\] m in the toolset's frame\)/,
  );
  // the grip (toolset z -0.03) is the origin; -Z forward: toolset +z becomes -z, toolset +x becomes -x
  const node = (n: string) => f.nodes.find((x) => x.name === n)!;
  const near = (a: number[], b: number[]) =>
    a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert.ok(
    near(node("drum").translation, [0, 0.032, -0.03]),
    `${node("drum").translation}`,
  );
  assert.deepEqual(node("drum").axis, [-1, 0, 0]);
  assert.equal(node("drum").motion, "turn");
  assert.ok(near(node("slider").translation, [0.07, 0, -0.03]));
  assert.deepEqual(node("slider").axis, [0, 0, -1]);
  assert.equal(node("slider").motion, "slide");
  assert.ok(
    near(node("muzzle").translation, [0, 0.032, -0.08]),
    "the muzzle lies ahead, on -Z",
  );
  assert.equal(node("muzzle").empty, true);
  assert.deepEqual(node("muzzle").axis, [0, 0, -1]);
  assert.ok(near(node("eject").translation, [-0.02, 0.04, -0.03]));
  assert.ok(near(node("grip").translation, [0, 0, 0]));
  // the reply: pivots, axes, empties, the frame, the stated normals
  assert.match(
    out.reply,
    /front -Z, up \+Y, the asset's left -X \(turned from the toolset's front \+Z/,
  );
  assert.match(out.reply, /origin at grip/);
  assert.match(
    out.reply,
    /drum \d+ triangles, pivot \[0, 0\.032, -0\.03\] m, turns about \[-1, 0, 0\]/,
  );
  assert.match(
    out.reply,
    /slider \d+ triangles, pivot \[0\.07, 0, -0\.03\] m, slides along \[0, 0, -1\]/,
  );
  assert.match(
    out.reply,
    /empties: grip at \[0, 0, 0\] m; muzzle at \[0, 0\.032, -0\.08\] m pointing \[0, 0, -1\]/,
  );
  assert.match(out.reply, /normals as the document states them/);
  assert.doesNotMatch(out.reply, /rebake/i);
  const back = readGlb(out.glb);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(compareGlbFacts(f, back.facts), []);
  assert.match(back.reply, /empties: grip .*muzzle .*eject/);
  assert.match(
    back.reply,
    /pivots: drum \[0, 0\.032, -0\.03\] m turn \[-1, 0, 0\]/,
  );
  // the drum's side normals are radial in the turned frame (axis along x, centre at y 0.032 z 0 there)
  const { json, f32 } = parts(out.glb);
  const di = json.nodes.findIndex((n: { name: string }) => n.name === "drum");
  const prim = json.meshes[json.nodes[di].mesh].primitives[0];
  const P = f32(prim.attributes.POSITION),
    N = f32(prim.attributes.NORMAL),
    T = f32(prim.attributes.TANGENT);
  let radial = 0,
    worst = 0;
  for (let i = 0; i < P.length / 3; i++) {
    const n = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
    const t = [T[i * 4], T[i * 4 + 1], T[i * 4 + 2]];
    assert.ok(
      Math.abs(n[0] * t[0] + n[1] * t[1] + n[2] * t[2]) < 1e-4,
      "tangent square to the normal",
    );
    if (Math.abs(n[0]) > 0.5) continue; // an end
    const r2 = [0, P[i * 3 + 1], P[i * 3 + 2]]; // the node sits on the axis
    const l = Math.hypot(r2[1], r2[2]);
    const d = (n[1] * r2[1] + n[2] * r2[2]) / l;
    worst = Math.max(worst, (Math.acos(Math.min(1, d)) * 180) / Math.PI);
    radial++;
  }
  assert.ok(radial >= 64);
  assert.ok(worst < 0.5, `drum normals radial within ${worst.toFixed(3)} deg`);
  // smooth corners share vertices: fewer than the flat file's
  const flat = writeGlb({ mesh: low, ...r, shading: undefined }, GAME);
  assert.ok(back.facts.vertices < flat.facts.vertices);
  assert.equal(flat.facts.normals, "flat");
  assert.match(
    flat.reply,
    /maps were baked for stated smooth normals, but flat facet normals are written/,
  );
});

test("export: a map baked for flat facets is not reused on smooth normals without a warning", () => {
  const plain = shadedSurface({});
  const smooth = shadedSurface({ shading: SMOOTH_DRUM });
  const mixed = writeGlb(
    { mesh: plain.low, ...plain.r, shading: smooth.r.shading },
    { name: "kit" },
  );
  assert.match(
    mixed.reply,
    /WARNING: the normal map was baked for the faces' own normals, not the stated smooth normals written here: it would tilt the shading\. Rebake/,
  );
  const ok = writeGlb({ mesh: smooth.low, ...smooth.r }, { name: "kit" });
  assert.doesNotMatch(ok.reply, /WARNING: the normal map was baked/);
});

test("export: glass with a lit mark gets its own small map, opaque where it glows, on TEXCOORD_1", () => {
  const { low, r } = shadedSurface({});
  const out = writeGlb({ mesh: low, ...r }, { name: "kit" });
  const g = out.facts.materials.find((m) => m.kind === "glass")!;
  assert.ok(g.ownMap, "glass has its own map");
  const [w, h] = g.ownMap!.split(" x ").map(Number);
  // the glass charts packed on their own (measured 41 x 110; one box round them in the atlas was 129 x 63)
  assert.ok(
    w * h <= 5000,
    `own map ${g.ownMap}: the glass charts packed, not a crop of the atlas`,
  );
  assert.match(out.reply, /its own \d+ x \d+ map with the lit mark opaque/);
  const back = readGlb(out.glb);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(compareGlbFacts(out.facts, back.facts), []);
  const { json, bin } = parts(out.glb);
  const mat = json.materials.find(
    (m: { extras?: { kind: string } }) => m.extras?.kind === "glass",
  );
  assert.equal(mat.alphaMode, "BLEND");
  assert.equal(mat.pbrMetallicRoughness.baseColorTexture.texCoord, 1);
  assert.equal(mat.emissiveTexture.texCoord, 1);
  const prim = json.meshes[0].primitives.find(
    (p: { material: number }) => json.materials[p.material] === mat,
  );
  assert.ok(prim.attributes.TEXCOORD_1 !== undefined);
  const img =
    json.images[
      json.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source
    ];
  const v = json.bufferViews[img.bufferView];
  const png = decodePNG(
    bin.subarray(v.byteOffset, v.byteOffset + v.byteLength),
  );
  const em = json.images[json.textures[mat.emissiveTexture.index].source];
  const ev = json.bufferViews[em.bufferView];
  const epng = decodePNG(
    bin.subarray(ev.byteOffset, ev.byteOffset + ev.byteLength),
  );
  let lit = 0,
    clear = 0;
  for (let i = 0; i < png.width * png.height; i++) {
    const e = Math.max(
      epng.data[i * 4],
      epng.data[i * 4 + 1],
      epng.data[i * 4 + 2],
    );
    if (e > 128) {
      lit++;
      assert.equal(png.data[i * 4 + 3], 255, "a glowing texel is opaque");
    } else if (e === 0 && png.data[i * 4 + 3] === Math.round(255 * 0.28))
      clear++;
  }
  assert.ok(lit > 10 && clear > 100, `${lit} lit, ${clear} clear texels`);
  // a glass without a mark keeps the shared atlas and its alpha factor, as before
  const noMark = shadedSurface({});
  const maps = {
    ...noMark.r.maps,
    emissive: new Uint8ClampedArray(noMark.r.maps.emissive.length),
  };
  const plain = writeGlb(
    { mesh: noMark.low, ...noMark.r, maps },
    { name: "kit" },
  );
  assert.equal(
    plain.facts.materials.find((m) => m.kind === "glass")!.ownMap,
    undefined,
  );
});

test("export: several map sets, one primitive per set, their own textures; the reader reads a JPEG map", () => {
  // two sets: the plate and block in one, the drum in the other (each its own unwrap and maps)
  const a = boxes([
    { name: "plate", min: [-0.04, 0, -0.02], max: [0.04, 0.006, 0.02] },
    { name: "block", min: [-0.03, 0.006, -0.01], max: [-0.01, 0.02, 0.01] },
  ]);
  const b = boxes([
    { name: "drum", min: [0.01, 0.006, -0.01], max: [0.03, 0.03, 0.01] },
  ]);
  const surf = (m: ReturnType<typeof boxes>, colour: string) => {
    const layout = unwrap(m, { size: 64 });
    const bk = bake(m, layout, { occlusion: false });
    const maps = compose(
      m,
      layout,
      bk,
      [],
      {},
      {},
      {
        assign: [
          { id: "c", material: { colour, roughness: 0.5, metallic: 0 } },
        ],
      },
    );
    return { mesh: m, layout, maps };
  };
  const out = writeGlb(
    [
      { ...surf(a, "#806040"), set: "near" },
      { ...surf(b, "#4060a0"), set: "far" },
    ],
    { name: "kit", nodes: "bodies", texelFloor: 0.1 },
  );
  assert.deepEqual(
    out.facts.materials.map((m) => m.name),
    ["kit_near", "kit_far"],
  );
  assert.deepEqual(
    out.facts.textures.map((t) => t.name),
    [
      "near_base_colour",
      "near_occlusion_roughness_metallic",
      "far_base_colour",
      "far_occlusion_roughness_metallic",
    ],
  );
  assert.deepEqual(
    out.facts.nodes.map((n) => [n.name, n.triangles]),
    [
      ["plate", 12],
      ["block", 12],
      ["drum", 12],
    ],
  );
  const back = readGlb(out.glb);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(compareGlbFacts(out.facts, back.facts), []);
  assert.throws(
    () =>
      writeGlb([
        { ...surf(a, "#806040"), set: "x" },
        { ...surf(b, "#4060a0"), set: "x" },
      ]),
    /two map sets are named "x"/,
  );
  // a JPEG base colour (an 8 x 8 picture) in place of the first map: read, no problem
  const jpeg = Buffer.from(
    "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJAB58//2Q==",
    "base64",
  );
  const { json, bin } = parts(out.glb);
  const pad = (4 - (bin.byteLength % 4)) % 4;
  json.bufferViews.push({
    buffer: 0,
    byteOffset: bin.byteLength + pad,
    byteLength: jpeg.length,
  });
  json.images[0] = {
    ...json.images[0],
    bufferView: json.bufferViews.length - 1,
    mimeType: "image/jpeg",
  };
  const newBin = new Uint8Array(
    bin.byteLength +
      pad +
      jpeg.length +
      ((4 - ((jpeg.length + pad + bin.byteLength) % 4)) % 4),
  );
  newBin.set(bin);
  newBin.set(jpeg, bin.byteLength + pad);
  json.buffers[0].byteLength = newBin.byteLength;
  const js = new TextEncoder().encode(JSON.stringify(json));
  const jsLen = js.length + ((4 - (js.length % 4)) % 4);
  const file = new Uint8Array(12 + 8 + jsLen + 8 + newBin.byteLength);
  const dv = new DataView(file.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, file.byteLength, true);
  dv.setUint32(12, jsLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  file.set(js, 20);
  file.fill(0x20, 20 + js.length, 20 + jsLen);
  dv.setUint32(20 + jsLen, newBin.byteLength, true);
  dv.setUint32(24 + jsLen, 0x004e4942, true);
  file.set(newBin, 28 + jsLen);
  const jr = readGlb(file);
  assert.deepEqual(jr.problems, []);
  assert.deepEqual(
    [jr.facts.textures[0].width, jr.facts.textures[0].height],
    [8, 8],
  );
});

test("export: occlusion black over a chart, a hard step inside a chart, and a non-metal kind with metal maps are warned about", () => {
  const m = boxes([
    { name: "wood_grip", min: [-0.02, 0, -0.01], max: [0.02, 0.03, 0.01] },
    { name: "lid", min: [-0.02, 0.03, -0.01], max: [0.02, 0.034, 0.01] },
  ]);
  const layout = unwrap(m, { size: 128 });
  const bk = bake(m, layout, { occlusion: false });
  const maps = compose(
    m,
    layout,
    bk,
    [],
    {},
    {},
    {
      named: { oak_wood: { colour: "#7a5230", roughness: 0.2, metallic: 0.6 } },
      assign: [
        { id: "w", material: "oak_wood", body: ["wood_grip"] },
        {
          id: "l",
          material: { colour: "#555555", roughness: 0.5, metallic: 1 },
          body: ["lid"],
        },
      ],
    },
  );
  // occlusion black on the grip's bottom chart; a hard half-black band across the lid's top chart
  const mr = Uint8ClampedArray.from(maps.metallicRoughness);
  const S = layout.size;
  const tri = new Int32Array(S * S).fill(-1);
  // texel to triangle by the layout's own cover
  const covered = bk.tri;
  for (let i = 0; i < S * S; i++) tri[i] = bk.covered[i] ? covered[i] : -1;
  const bottom = m.regions.findIndex((x) => x.name === "wood_grip:bottom");
  const top = m.regions.findIndex((x) => x.name === "lid:top");
  let lidLo = Infinity,
    lidHi = -Infinity;
  for (let i = 0; i < S * S; i++)
    if (tri[i] >= 0 && m.region[tri[i]] === top) {
      const x = i % S;
      lidLo = Math.min(lidLo, x);
      lidHi = Math.max(lidHi, x);
    }
  const mid = (lidLo + lidHi) / 2;
  for (let i = 0; i < S * S; i++) {
    if (tri[i] < 0) continue;
    if (m.region[tri[i]] === bottom) mr[i * 4] = 3;
    if (m.region[tri[i]] === top) mr[i * 4] = i % S < mid ? 20 : 240;
  }
  const out = writeGlb(
    { mesh: m, layout, maps: { ...maps, metallicRoughness: mr } },
    { name: "kit", texelFloor: 0.1 },
  );
  assert.match(
    out.reply,
    /WARNING: occlusion is under 0\.05 on every texel of 1 charts \(\d+ texels\): chart \d+ \(wood_grip, \d+ texels\)/,
  );
  assert.match(
    out.reply,
    /WARNING: occlusion steps hard \(over 0\.4 from one texel to the next\) inside 1 charts: chart \d+ \(lid, \d+ steps\)/,
  );
  assert.match(
    out.reply,
    /WARNING: material kind check: "oak_wood" \(wood\): metalness 0\.60 \(over 0\.05\), roughness 0\.20 \(under wood's 0\.4\)/,
  );
  assert.doesNotMatch(out.reply, /"custom"/);
});
