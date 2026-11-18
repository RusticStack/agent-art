// Body UVs and the painted skin: a valid mirror-symmetric layout shared by both bases, the face
// densest; one tone value from light to dark; painted eyes open and closed; detail layers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { bodyUVs, uvLines } from "../../../src/core3d/human/uv.ts";
import {
  paintSkin,
  skinColour,
  skinGlb,
} from "../../../src/core3d/human/skin.ts";
import { readGlb } from "../../../src/core3d/backends/gltf.ts";
import { cover } from "../../../src/core3d/surface/raster.ts";
import type { UVLayout } from "../../../src/core3d/surface/unwrap.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/index.ts";

const female = loadBase("female");
const male = loadBase("male");
const layout = bodyUVs(female, { size: 512, iterations: 20 });

test("the body layout: every face placed once, no overlap, no fold, face densest", () => {
  const uv = layout.uv;
  assert.equal(uv.length, (female.triangles.length / 3) * 6);
  for (const x of uv) assert.ok(x > 0 && x < 1, `uv ${x} outside the atlas`);
  const c = cover({ size: 512, uv } as unknown as UVLayout);
  assert.equal(c.overlaps, 0);
  for (const ch of layout.charts)
    assert.equal(ch.folded, 0, `${ch.name} folded`);
  const face = layout.charts.find((ch) => ch.name === "face")!;
  const leg = layout.charts.find((ch) => ch.name === "left_leg")!;
  const hand = layout.charts.find((ch) => ch.name === "left_index")!;
  assert.ok(face.density > 2 * leg.density, uvLines(layout).join("\n"));
  assert.ok(hand.density > 1.4 * leg.density);
  assert.ok(
    face.stretch < 1.3 && leg.stretch < 1.8,
    `${face.stretch} ${leg.stretch}`,
  );
  assert.match(uvLines(layout)[0], /^body uv: \d+ charts on 512 x 512/);
});

test("both bases carry the same stored UVs (one layout for both sexes)", () => {
  const a = female.carried.uv!,
    b = male.carried.uv!;
  assert.equal(a.length, (female.triangles.length / 3) * 6);
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.equal(cover({ size: 2048, uv: a } as unknown as UVLayout).overlaps, 0);
});

test("the layout is mirror-symmetric: a right face sits at 1 - u of its left twin", () => {
  const T = female.triangles;
  const key = (t: number) =>
    [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]].sort((a, b) => a - b).join(",");
  const byKey = new Map<string, number>();
  for (let t = 0; t < T.length / 3; t++) byKey.set(key(t), t);
  const leg = layout.charts.findIndex((ch) => ch.name === "left_leg");
  let checked = 0;
  for (let t = 0; t < T.length / 3 && checked < 40; t++) {
    if (layout.chartOf[t] !== leg) continue;
    const m = [0, 1, 2].map((k) => female.mirror[T[t * 3 + k]]);
    const mt = byKey.get([...m].sort((a, b) => a - b).join(","))!;
    for (let k = 0; k < 3; k++) {
      const j = [0, 1, 2].find((q) => T[mt * 3 + q] === m[k])!;
      assert.ok(
        Math.abs(layout.uv[mt * 6 + j * 2] - (1 - layout.uv[t * 6 + k * 2])) <
          1e-6,
      );
      assert.ok(
        Math.abs(layout.uv[mt * 6 + j * 2 + 1] - layout.uv[t * 6 + k * 2 + 1]) <
          1e-6,
      );
    }
    checked++;
  }
  assert.ok(checked > 10);
});

/** The base colour at the texel holding a point near a landmark (the first texel of its face). */
function texelAt(
  maps: { size: number; baseColor: Uint8ClampedArray },
  faceOf: number,
): number[] {
  const S = maps.size;
  const u =
    (layout.uv[faceOf * 6] +
      layout.uv[faceOf * 6 + 2] +
      layout.uv[faceOf * 6 + 4]) /
    3;
  const v =
    (layout.uv[faceOf * 6 + 1] +
      layout.uv[faceOf * 6 + 3] +
      layout.uv[faceOf * 6 + 5]) /
    3;
  const i = (Math.floor(v * S) * S + Math.floor(u * S)) * 4;
  return [maps.baseColor[i], maps.baseColor[i + 1], maps.baseColor[i + 2]];
}

test("one tone value moves the skin from very light to very dark, warmer when dark", () => {
  const l = skinColour(0);
  const d = skinColour(1);
  assert.ok(l[0] + l[1] + l[2] > 2.3 && d[0] + d[1] + d[2] < 0.6);
  // red-brown undertone: red over blue stays above 1.2 at every tone
  for (const t of [0, 0.25, 0.5, 0.75, 1])
    assert.ok(skinColour(t)[0] / skinColour(t)[2] > 1.2);
  const navelFace = female.landmarks.find((x) => x.name === "navel")!.face;
  const light = paintSkin(female, layout, { tone: 0.1, underwear: false });
  const dark = paintSkin(female, layout, { tone: 0.9, underwear: false });
  const a = texelAt(light, navelFace),
    b = texelAt(dark, navelFace);
  assert.ok(a[0] > b[0] + 80, `${a} vs ${b}`);
  assert.match(light.lines[0], /^skin tone 0\.10 \(#[0-9a-f]{6}\)/);
});

test("eyes open and closed, brows, lips and nails are painted; same input, same maps", () => {
  const open = paintSkin(male, layout, { tone: 0.5 }, male.positions);
  const shut = paintSkin(
    male,
    layout,
    { tone: 0.5, eyes: "closed" },
    male.positions,
  );
  assert.match(
    open.lines[1],
    // the default eye is the natural one since P7.10 (was painted)
    /eyes open natural .* brows straight #2a1c14 \([1-9]\d* texels\), lips [1-9]\d* texels \([1-9]\d* planes\), nostrils [1-9]\d* texels, nails [1-9]\d* texels/,
  );
  assert.match(shut.lines[1], /eyes closed/);
  let diff = 0;
  for (let i = 0; i < open.baseColor.length; i++)
    if (open.baseColor[i] !== shut.baseColor[i]) diff++;
  assert.ok(diff > 20);
  const again = paintSkin(male, layout, { tone: 0.5 }, male.positions);
  assert.deepEqual(again.baseColor, open.baseColor);
  // roughness: wet eyes and lips smoother than skin
  assert.ok(open.orm.some((x, i) => i % 4 === 1 && x < 60));
});

test("detail layers each take one value; a scar lands where it is stated", () => {
  const plain = paintSkin(female, layout, { tone: 0.4 });
  const marked = paintSkin(female, layout, {
    tone: 0.4,
    layers: [
      { kind: "scar", at: "left_brow", amount: 1 },
      { kind: "freckles", amount: 0.8 },
      { kind: "wrinkles", amount: 0.6 },
      { kind: "stubble", amount: 0.5 },
      { kind: "dirt", amount: 0.5 },
    ],
  });
  for (const k of ["scar", "freckles", "wrinkles", "stubble", "dirt"])
    assert.match(
      marked.lines.join("\n"),
      new RegExp(`layer ${k} [0-9.]+: [1-9]\\d* texels`),
    );
  const scar =
    /layer scar 1: \d+ texels at \[([-0-9.]+), ([-0-9.]+), ([-0-9.]+)\] m/.exec(
      marked.lines.join("\n"),
    )!;
  const eye = landmarkAt(female, "left_eye");
  assert.ok(+scar[1] > 0 && Math.abs(+scar[2] - eye[1]) < 0.04, scar[0]);
  let diff = 0;
  for (let i = 0; i < plain.baseColor.length; i++)
    if (plain.baseColor[i] !== marked.baseColor[i]) diff++;
  assert.ok(diff > 100);
  assert.throws(
    () => paintSkin(female, layout, { tone: 1.4 }),
    /tone 1\.4 is outside 0 to 1/,
  );
  assert.throws(
    () =>
      paintSkin(female, layout, {
        layers: [{ kind: "scar", at: "left_elbow_x" }],
      }),
    /no landmark or region "left_elbow_x"/,
  );
});

test("a painted body exports as glb with its UVs, base colour and roughness maps", () => {
  const maps = paintSkin(
    female,
    { size: 256, uv: female.carried.uv! },
    { tone: 0.6 },
  );
  const r = skinGlb(female, maps, { name: "female" });
  assert.ok(r.glb.length > 50_000);
  const back = readGlb(r.glb);
  assert.deepEqual(back.problems, []);
  assert.ok(back.json.images.length >= 2, r.reply);
  assert.ok(
    back.json.meshes[0].primitives[0].attributes.TEXCOORD_0 !== undefined,
  );
  assert.ok(
    back.json.materials[0].pbrMetallicRoughness.metallicRoughnessTexture,
  );
});
