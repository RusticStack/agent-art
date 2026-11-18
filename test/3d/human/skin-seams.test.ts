// Skin paint without speckle or seams: the tone read on either side of every UV seam edge is the
// same within a stated limit, from very light to very dark skin; neighbouring facets on a calm
// plane carry no random per-facet tone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../src/core3d/human/skin.ts";
import { seamTone } from "../../../src/core3d/human/seams.ts";

for (const sex of ["female", "male"] as const)
  test(`${sex}: no tone step across the UV seams (very light, middle, very dark)`, () => {
    const f = loadBase(sex);
    for (const tone of [0.05, 0.5, 0.95]) {
      // skin only: the underwear's hard edges cross seams by design and the 4 % inset samples
      // either side of such an edge fall on different sides of the cloth border
      const m = paintSkin(
        f,
        { size: 1024, uv: f.carried.uv! },
        { tone, underwear: false },
      );
      const r = seamTone(f, m.baseColor, m.size);
      // limits in 0..255 per channel; the paint before P7.10 measured mean 4.9 to 17.4, p95 10.9 to 41
      assert.ok(r.edges > 300, `${r.edges} seam edges`);
      assert.ok(r.mean <= 2.5, `${sex} tone ${tone}: mean step ${r.mean}`);
      assert.ok(
        r.p95 <= 4,
        `${sex} tone ${tone}: 95th percentile step ${r.p95}`,
      );
    }
  });

test("no per-facet speckle: the paint changes smoothly from facet to facet on the forehead", () => {
  const f = loadBase("male");
  const m = paintSkin(
    f,
    { size: 1024, uv: f.carried.uv! },
    { tone: 0.4, planes: 0 },
  );
  // the forehead's faces: the mean colour of each, compared with its neighbours'. P7.10: the head
  // template's forehead is 6 faces; the cranium's calm planes (the scalp) are read with it
  const r = seamTone(f, m.baseColor, m.size, f.carried.uv!);
  assert.ok(r.mean < 2.5);
  const T = f.triangles;
  const fore = new Set<number>();
  for (const reg of f.regions)
    if (reg.name === "forehead" || reg.name === "scalp")
      for (const v of reg.vertices) fore.add(v);
  const S = m.size;
  const centre = (t: number) => {
    const uv = f.carried.uv!;
    const u = (uv[t * 6] + uv[t * 6 + 2] + uv[t * 6 + 4]) / 3,
      v = (uv[t * 6 + 1] + uv[t * 6 + 3] + uv[t * 6 + 5]) / 3;
    const i =
      (Math.min(S - 1, Math.floor(v * S)) * S +
        Math.min(S - 1, Math.floor(u * S))) *
      4;
    return (m.baseColor[i] + m.baseColor[i + 1] + m.baseColor[i + 2]) / 3;
  };
  const faces: number[] = [];
  for (let t = 0; t < T.length / 3; t++)
    if (fore.has(T[t * 3]) && fore.has(T[t * 3 + 1]) && fore.has(T[t * 3 + 2]))
      faces.push(t);
  assert.ok(faces.length >= 10);
  const vals = faces.map(centre);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(
    vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length,
  );
  // the old paint: a random tone per facet of 14 % of the value (about 20 levels on this tone)
  assert.ok(sd < 6, `forehead facet tone spread ${sd.toFixed(1)} levels`);
});
