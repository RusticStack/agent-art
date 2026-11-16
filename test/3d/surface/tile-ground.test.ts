// Ground and made surfaces built from statements: lichen rosettes, a trodden path (lanes, roots,
// stones, footprints), rock (facets, bedding, joints), fired clay (rings, slip, soot), hide (scraped
// or hair, seams); the bake's albedo check and its slope limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const one = (
  layer: object,
  size: number | [number, number] = 1,
  res = 256,
  bake: object = {},
) =>
  bakeTileDoc({
    size,
    resolution: res,
    seed: 5,
    layers: [{ id: "g", kind: "fill", colour: "#6a5a48" }, layer as never],
    bake: { occlusion: false, ...bake },
  });
const lineOf = (r: { lines: string[] }, start: string) =>
  r.lines.find((l) => l.startsWith(start))!;
const lum = (b: Uint8Array, i: number) =>
  0.2126 * b[i * 4] + 0.7152 * b[i * 4 + 1] + 0.0722 * b[i * 4 + 2];

test("lichen: clusters of lobed rosettes, pale rims, raised a little", () => {
  const r = one({
    id: "l",
    kind: "lichen",
    size_mm: [20, 60],
    count: 20,
    per_cluster: [3, 6],
    colours: ["#505840", "#e0e0c8"],
  });
  assert.match(
    lineOf(r, 'lichen "l"'),
    /\d+ rosettes 20 mm to 60 mm in 20 clusters/,
  );
  const share = Number(/covers (\d+) %/.exec(lineOf(r, 'lichen "l"'))![1]);
  assert.ok(share > 3 && share < 60, `cover ${share} %`);
  assert.ok(r.maps.max > 0.0002, `raised ${r.maps.max}`);
});

test("path: compacted lanes as its cover, roots standing out of the soil, stones, footprints", () => {
  const r = one(
    {
      id: "p",
      kind: "path",
      lanes: { width_mm: 600, share: 0.5 },
      roots: { count: 3, width_mm: [50, 80] },
      stones: { count: 12 },
      footprints: { count: 6 },
    },
    2,
    256,
  );
  const line = lineOf(r, 'path "p"');
  assert.match(line, /6 footprint hollows/);
  assert.match(line, /12 embedded stones/);
  assert.match(line, /3 roots .* tapering and forking \(\d+ segments\)/);
  const share = Number(/covers (\d+) %/.exec(line)![1]);
  assert.ok(share > 20 && share < 80, `lanes ${share} %`);
  // roots stand out: the highest point is well above the soil relief
  assert.ok(r.maps.max > 0.015, `highest ${r.maps.max}`);
});

test("rock: facets, bedding ledges and joints; its cover is the joints, for moss", () => {
  const r = bakeTileDoc({
    size: 2,
    resolution: 256,
    seed: 3,
    layers: [
      {
        id: "r",
        kind: "rock",
        bedding: { thickness_mm: 150, step_mm: 10 },
        joints: { size_mm: [600, 500], depth_mm: 25 },
      },
      {
        id: "m",
        kind: "fill",
        colour: "#40a020",
        mode: "paint",
        mask: { layer: { id: "r", from: 0.3, to: 0.6 } },
      },
    ],
    bake: { occlusion: false },
  });
  const line = lineOf(r, 'rock "r"');
  assert.match(line, /facets .* bedding ledges every .* joints about/);
  const share = Number(/covers (\d+) %/.exec(lineOf(r, 'fill "m"'))![1]);
  assert.ok(share > 0 && share < 25, `joints ${share} %`);
  assert.ok(r.maps.min < -0.015, `joints deep ${r.maps.min}`);
});

test("clay: rings a whole number down the tile, a darker slip band, soot graded toward its line", () => {
  const r = one(
    {
      id: "c",
      kind: "clay",
      rings: { pitch_mm: 8 },
      slip: { from: 0.2, to: 0.4, colour: "#402010" },
      soot: { at: 0.8, width: 0.3, strength: 0.8 },
      colours: ["#c08050"],
    },
    0.5,
    256,
  );
  assert.match(
    lineOf(r, 'clay "c"'),
    /\d+ throwing rings .* slip .* soot graded/,
  );
  const { base, w, h } = r.maps;
  const rowLum = (fy: number) => {
    const y = Math.floor(fy * h);
    let s = 0;
    for (let x = 0; x < w; x++) s += lum(base, y * w + x);
    return s / w;
  };
  const body = rowLum(0.6),
    slip = rowLum(0.3),
    soot = rowLum(0.8);
  assert.ok(slip < body * 0.6, `slip ${slip} body ${body}`);
  assert.ok(soot < body * 0.7, `soot ${soot} body ${body}`);
  // soot is graded: halfway out it is between
  const half = rowLum(0.8 + 0.07);
  assert.ok(half > soot && half < body, `graded ${soot} < ${half} < ${body}`);
});

test("hide: scraped skin or hair with whorls; stitched seams darken toward them", () => {
  const s = one(
    {
      id: "h",
      kind: "hide",
      surface: "scraped",
      seams: { count: 1, stitch_mm: 10 },
    },
    1,
    256,
  );
  assert.match(
    lineOf(s, 'hide "h"'),
    /scraped skin: grain creases .* 1 stitched seams along x, 100 stitches/,
  );
  const { base, w, h } = s.maps;
  const at = (fy: number) => {
    const y = Math.floor(fy * h);
    let t = 0;
    for (let x = 0; x < w; x++) t += lum(base, y * w + x);
    return t / w;
  };
  assert.ok(at(0.5) < at(0.25) * 0.95, `seam ${at(0.5)} away ${at(0.25)}`);
  const hair = one(
    {
      id: "h",
      kind: "hide",
      surface: "hair",
      hair: { length_mm: 40, whorls: 2 },
    },
    1,
    256,
  );
  assert.match(lineOf(hair, 'hide "h"'), /hair 40 mm long .* 2 whorls/);
});

test("albedo: the bake says the base colour's mean lightness and flags it outside a stated range", () => {
  const dark = bakeTileDoc({
    size: 1,
    resolution: 64,
    layers: [{ id: "g", kind: "fill", colour: "#141008" }],
    bake: { albedo: [0.16, 0.5] },
  });
  assert.match(
    dark.lines.join("\n"),
    /albedo: mean lightness 0\.0\d .*TOO DARK/,
  );
  const ok = bakeTileDoc({
    size: 1,
    resolution: 64,
    layers: [{ id: "g", kind: "fill", colour: "#6a5a48" }],
    bake: { albedo: [0.16, 0.5] },
  });
  assert.match(ok.lines.join("\n"), /albedo: mean lightness 0\.3\d .*: ok/);
});

test("max_slope_deg: the normal map eases steep walls toward the limit", () => {
  const doc = (bake: object) =>
    bakeTileDoc({
      size: 1,
      resolution: 128,
      layers: [
        { id: "g", kind: "fill", colour: "#6a5a48" },
        { id: "r", kind: "ribs", pitch_mm: 50, depth_mm: 60, profile: "flat" },
      ],
      bake: { occlusion: false, ...bake },
    });
  const minZ = (r: ReturnType<typeof doc>) => {
    let m = 255;
    for (let i = 0; i < r.maps.w * r.maps.h; i++)
      m = Math.min(m, r.maps.normal[i * 4 + 2]);
    return (m - 127.5) / 127.5;
  };
  const raw = minZ(doc({})),
    held = minZ(doc({ max_slope_deg: 45 }));
  assert.ok(raw < Math.cos((65 * Math.PI) / 180), `raw normal z ${raw}`);
  assert.ok(held > Math.cos((48 * Math.PI) / 180), `held normal z ${held}`);
});

test("thatch look straw: overlapping stems, a ragged lower edge (no straight step), a bad look refused", () => {
  const doc = (look: string) =>
    bakeTileDoc({
      size: 1,
      resolution: 256,
      seed: 3,
      layers: [
        {
          id: "t",
          kind: "thatch",
          look,
          course_mm: 200,
          length_mm: [260, 380],
          width_mm: [3, 5],
          rise_mm: 10,
          ragged_mm: 60,
        } as never,
      ],
      bake: { occlusion: false },
    });
  const r = doc("straw");
  assert.match(
    lineOf(r, 'thatch "t"'),
    /straw: 5 courses .* 3 sheets of \d+ stems .* ragged over 60 mm/,
  );
  // where each column's course ends: the row of the largest height drop; it wanders down the tile
  const H = r.field.height,
    w = r.maps.w,
    h = r.maps.h;
  const ends: number[] = [];
  for (let x = 0; x < w; x += 8) {
    let best = 0,
      at = 0;
    for (let y = 1; y < h / 5; y++) {
      const d = H[(y - 1) * w + x] - H[y * w + x];
      if (d > best) ((best = d), (at = y));
    }
    ends.push(at);
  }
  const mean = ends.reduce((a, b) => a + b, 0) / ends.length;
  const sd = Math.sqrt(
    ends.reduce((a, b) => a + (b - mean) ** 2, 0) / ends.length,
  );
  assert.ok(sd > 2, `lower edge spread ${sd.toFixed(1)} texels`);
  assert.throws(() => doc("bales"), /look must be "straw" or "bundles"/);
});
