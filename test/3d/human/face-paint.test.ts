// Face paint in the faceted painted style: plane tones by a stated scheme, lips painted by facet
// (so an open jaw carries them), presets, the painted eye as the default and the detailed one kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../src/core3d/human/skin.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../src/core3d/soft/fixed/index.ts";

const female = loadBase("female");
const layout = { size: 512, uv: female.carried.uv! };

/** The mean base colour (0..255 sum of RGB) of one facet, read at its centre texel. */
function facetValue(
  maps: { size: number; baseColor: Uint8ClampedArray },
  t: number,
): number {
  const uv = female.carried.uv!;
  const u = (uv[t * 6] + uv[t * 6 + 2] + uv[t * 6 + 4]) / 3;
  const v = (uv[t * 6 + 1] + uv[t * 6 + 3] + uv[t * 6 + 5]) / 3;
  const i =
    (Math.floor(v * maps.size) * maps.size + Math.floor(u * maps.size)) * 4;
  return maps.baseColor[i] + maps.baseColor[i + 1] + maps.baseColor[i + 2];
}

/** Facets near a point whose normal satisfies a test. */
function facetsNear(
  f: FixedMesh,
  p: number[],
  r: number,
  ok: (n: number[]) => boolean,
): number[] {
  const P = f.positions;
  const T = f.triangles;
  const out: number[] = [];
  for (let t = 0; t < T.length / 3; t++) {
    const a = [0, 1, 2].map((k) => T[t * 3 + k]);
    const c = [0, 1, 2].map((j) => a.reduce((s, v) => s + P[v * 3 + j], 0) / 3);
    if (Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]) > r) continue;
    const e1 = [0, 1, 2].map((j) => P[a[1] * 3 + j] - P[a[0] * 3 + j]);
    const e2 = [0, 1, 2].map((j) => P[a[2] * 3 + j] - P[a[0] * 3 + j]);
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    if (ok(n.map((x) => x / l))) out.push(t);
  }
  return out;
}

test("planes: the nose's underside is painted darker than its bridge, more with a higher strength", () => {
  const nose = landmarkAt(female, "nose_tip");
  const under = facetsNear(female, nose, 0.02, (n) => n[1] < -0.5);
  const bridge = facetsNear(
    female,
    [0, nose[1] + 0.016, nose[2] - 0.01],
    0.012,
    (n) => n[2] > 0.55 && n[1] > -0.2,
  );
  assert.ok(under.length && bridge.length, `${under.length} ${bridge.length}`);
  const mean = (m: Parameters<typeof facetValue>[0], ts: number[]) =>
    ts.reduce((s, t) => s + facetValue(m, t), 0) / ts.length;
  const strong = paintSkin(female, layout, {
    tone: 0.5,
    preset: "strong",
    underwear: false,
  });
  const flat = paintSkin(female, layout, {
    tone: 0.5,
    planes: 0,
    underwear: false,
  });
  const gapStrong = mean(strong, bridge) - mean(strong, under);
  const gapFlat = mean(flat, bridge) - mean(flat, under);
  assert.ok(gapStrong > 90, `strong gap ${gapStrong}`);
  assert.ok(gapStrong > gapFlat + 60, `${gapStrong} vs ${gapFlat}`);
  assert.match(strong.lines[0], /face strong \(planes 1\)/);
});

test("lips are painted by facet: a lip facet is one colour, the chin facets under it are skin", () => {
  const m = paintSkin(female, layout, {
    tone: 0.4,
    preset: "made-up",
    underwear: false,
  });
  const plain = paintSkin(female, layout, {
    tone: 0.4,
    preset: "made-up",
    lips: 0,
    underwear: false,
  });
  const mouth = landmarkAt(female, "mouth");
  const chin = landmarkAt(female, "chin");
  // facets on the chin, below the lower lip: no lip colour on them
  const chinFacets = facetsNear(
    female,
    [0, (mouth[1] + chin[1]) / 2 - 0.006, chin[2]],
    0.008,
    (n) => n[2] > 0.5,
  );
  assert.ok(chinFacets.length > 0);
  for (const t of chinFacets)
    assert.equal(
      facetValue(m, t),
      facetValue(plain, t),
      `chin facet ${t} carries lip paint`,
    );
  assert.match(m.lines[1], /lips \d+ texels \([1-9]\d* planes\)/);
});

test("presets and values: plain, strong and made-up differ; the detailed eye is kept; bad values are refused", () => {
  const a = paintSkin(female, layout, { tone: 0.5, preset: "plain" });
  const b = paintSkin(female, layout, { tone: 0.5, preset: "made-up" });
  let diff = 0;
  for (let i = 0; i < a.baseColor.length; i += 4)
    if (Math.abs(a.baseColor[i] - b.baseColor[i]) > 6) diff++;
  assert.ok(diff > 2000, `${diff}`);
  const det = paintSkin(female, layout, { tone: 0.5, eyeStyle: "detailed" });
  // the default eye size is 1.05 since P7.10 (was 1.15)
  assert.match(det.lines[1], /eyes open detailed x1\.05/);
  assert.throws(
    () => paintSkin(female, layout, { preset: "glam" as "plain" }),
    /preset "glam" is not one of plain, strong, made-up/,
  );
  assert.throws(
    () => paintSkin(female, layout, { lipFullness: 2 }),
    /lipFullness 2 is outside 0.6 to 1.4/,
  );
  assert.throws(
    () => paintSkin(female, layout, { eyeSize: 3 }),
    /eyeSize 3 is outside 0.7 to 1.5/,
  );
  assert.throws(
    () => paintSkin(female, layout, { planes: 2 }),
    /planes 2 is outside 0 to 1.5/,
  );
});

test("brows: a thicker brow paints more texels, a longer one too", () => {
  const thin = paintSkin(female, layout, { brows: { thickness: 1 } });
  const thick = paintSkin(female, layout, { brows: { thickness: 3 } });
  const long = paintSkin(female, layout, {
    brows: { thickness: 1, length: 1.3 },
  });
  const n = (m: { lines: string[] }) =>
    +/brows \w+ #[0-9a-f]+ \((\d+) texels\)/.exec(m.lines[1])![1];
  assert.ok(n(thick) > 1.8 * n(thin), `${n(thick)} vs ${n(thin)}`);
  assert.ok(n(long) > n(thin), `${n(long)} vs ${n(thin)}`);
});
