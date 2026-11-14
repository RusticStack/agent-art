// Decals: one path for lettering, labels, symbols and stripes, placed on a named face by an anchor,
// an edge, a point or a picture point, rasterised at the face's texel density, never mirrored,
// wrapped over edges and round a cylinder, numbered along a pattern, and kept or reported lost
// like any layer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import type { Bake } from "../../../src/core3d/surface/bake.ts";
import { decalClose, decalLines } from "../../../src/core3d/surface/decal.ts";
import { projectToPicture } from "../../../src/core3d/surface/guide.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { block, round } from "./solids.ts";

type V3 = [number, number, number];
const { mesh } = await block();
const layout = unwrap(mesh, { density: 3000 });
const maps = bake(mesh, layout, { occlusion: false });
const { mesh: rod } = await round();
const rodLayout = unwrap(rod, { density: 3000 });
const rodMaps = bake(rod, rodLayout, { occlusion: false });
const INK = [230, 40, 30];

/** Base colour at the covered texel of a face nearest a point. */
function at(
  b: Bake,
  base: Uint8ClampedArray,
  face: string | null,
  p: V3,
): { rgb: number[]; d: number } {
  let best = Infinity,
    bi = -1;
  for (let i = 0; i < b.size * b.size; i++) {
    if (!b.covered[i]) continue;
    if (face && !b.faceNames[b.face[i]].startsWith(face)) continue;
    const d = Math.hypot(
      b.position[i * 3] - p[0],
      b.position[i * 3 + 1] - p[1],
      b.position[i * 3 + 2] - p[2],
    );
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return { rgb: [...base.slice(bi * 4, bi * 4 + 3)], d: best };
}
const isInk = (c: number[]) =>
  Math.abs(c[0] - INK[0]) + Math.abs(c[1] - INK[1]) + Math.abs(c[2] - INK[2]) <
  60;
/** Texels of ink (or, with `least`, at least that share of ink over the grey ground or a dark label box). */
function inkTexels(
  b: Bake,
  base: Uint8ClampedArray,
  faceStart?: string,
  least?: number,
) {
  let n = 0;
  for (let i = 0; i < b.size * b.size; i++)
    if (
      b.covered[i] &&
      (!faceStart || b.faceNames[b.face[i]].startsWith(faceStart)) &&
      (least === undefined
        ? isInk([...base.slice(i * 4, i * 4 + 3)])
        : base[i * 4] > 32 + least * (INK[0] - 32) &&
          base[i * 4 + 1] < 128 - least * (128 - INK[1]))
    )
      n++;
  return n;
}
const decal = (id: string, d: LayerSpec["decal"]): LayerSpec => ({
  id,
  kind: "decal",
  colour: "#e6281e",
  decal: d,
});
const run = (
  m: RegionMesh,
  l: typeof layout,
  b: Bake,
  layers: LayerSpec[],
  ctx = {},
) => compose(m, l, b, layers, ctx, { colour: "#808080" });

test("a symbol on a flat face reads the right way round from outside, on the near and the far side", () => {
  // the arrow points along the face's right: its head is wide, its tail is a thin shaft
  // (the block: x -30 to 30 mm, y 0 to 50, z -60 to 60; "left" looks along +z, "right" along -z)
  for (const [face, n, p] of [
    ["blk:base.top", [0, 1, 0], [0, 0.05, 0.035]],
    ["blk:base.left", [0, 0, 1], [0, 0.025, 0.06]],
    ["blk:base.right", [0, 0, -1], [0, 0.025, -0.06]],
    ["blk:base.end", [1, 0, 0], [0.03, 0.025, 0.035]],
  ] as [string, V3, V3][]) {
    const f = run(mesh, layout, maps, [
      decal("arrow", {
        face,
        symbol: "arrow",
        size_mm: [20, 10],
        at: { point: p },
      }),
    ]);
    const r = f.decals[0];
    assert.equal(r.face, face);
    assert.deepEqual(
      r.normal.map((v) => Math.round(v)),
      n,
    );
    // right = up x normal: seen from outside, the head is on the viewer's right
    const up: V3 = Math.abs(n[1]) > 0.9 ? [0, 0, -1] : [0, 1, 0];
    const right: V3 = [
      up[1] * n[2] - up[2] * n[1],
      up[2] * n[0] - up[0] * n[2],
      up[0] * n[1] - up[1] * n[0],
    ];
    const c = r.centre;
    const head: V3 = [0, 1, 2].map(
      (k) => c[k] + right[k] * 0.004 + up[k] * 0.002,
    ) as V3;
    const tail: V3 = [0, 1, 2].map(
      (k) => c[k] - right[k] * 0.004 + up[k] * 0.002,
    ) as V3;
    assert.ok(
      isInk(at(maps, f.baseColor, face, head).rgb),
      `${face}: head inked`,
    );
    assert.ok(
      !isInk(at(maps, f.baseColor, face, tail).rgb),
      `${face}: above the shaft not inked (not mirrored)`,
    );
    assert.equal(r.clipped, null);
  }
});

test("text on a face: size in mm and texels, a box behind it, alignment and lines; small text warns with the density that reads", () => {
  const f = run(mesh, layout, maps, [
    decal("serial", {
      face: "blk:base.left",
      text: ["UNIT 7", "A-12 / B"],
      height_mm: 4,
      align: "left",
      spacing: 0.05,
      box: { colour: "#f0f0e8", padding_mm: 1.5, border_mm: 0.5 },
      at: { anchor: "top_left", offset_mm: [4, -4] },
    }),
    decal("tiny", {
      face: "blk:base.right",
      text: "ROW 3",
      height_mm: 1.2,
      stencil: true,
    }),
  ]);
  const [s, t] = f.decals;
  assert.equal(s.cap_mm, 4);
  assert.ok(Math.abs(s.cap_texels! - 12) < 0.6, `cap ${s.cap_texels} texels`);
  assert.ok(s.size_mm[0] > 20 && s.size_mm[1] > 4 * 2.5, `${s.size_mm}`);
  assert.equal(s.warnings.length, 0);
  assert.equal(s.clipped, null);
  // the box's top-left corner is 4 mm in from the face's top-left corner
  assert.ok(f.touched.serial > 500);
  const lines = decalLines(f.decals);
  assert.match(lines[0], /decals: 2 placed, 1 warning/);
  assert.match(
    lines.join("\n"),
    /tiny: text 1\.20 mm high is 3\.6 texels: under 8 it does not read; give this face 6700 texels\/m .* or make the text 2\.67 mm high/,
  );
  assert.match(
    lines.join("\n"),
    /serial on blk:base\.left: text "UNIT 7" \/ "A-12 \/ B" in a label box, [\d.]+ x [\d.]+ mm, cap 4 mm = 12(\.\d)? texels at \d+ texels\/m/,
  );
  assert.ok(t.cap_texels! < 8);
  // a stated line width sets the letter spacing; a slant leans the letters without changing it
  const w = run(mesh, layout, maps, [
    decal("wide", {
      face: "blk:base.left",
      text: "SPACED OUT",
      height_mm: 4,
      width_mm: 70,
      slant: 12,
    }),
  ]);
  assert.ok(
    Math.abs(w.decals[0].size_mm[0] - 70) < 0.5,
    `${w.decals[0].size_mm}`,
  );
  // an unknown glyph is refused with the set the font has
  assert.throws(
    () =>
      run(mesh, layout, maps, [
        decal("bad", { face: "blk:base.left", text: "A~B", height_mm: 3 }),
      ]),
    /no glyph for "~"/,
  );
});

test("text that runs off its face is reported clipped by letter, or wraps over the edge onto the next face", () => {
  // the left face is 120 x 50 mm; 30 mm letters do not fit without wrap
  const off = run(mesh, layout, maps, [
    decal("big", {
      face: "blk:base.left",
      text: "ABCDEFG",
      height_mm: 30,
      wrap: false,
    }),
  ]);
  assert.match(
    off.decals[0].clipped ?? "",
    /% of the ink did not land: A \(line 1\).*G \(line 1\)/,
  );
  // a label hanging over the top edge of the end face goes on over the chamfer onto the top
  const over = run(mesh, layout, maps, [
    decal("hang", {
      face: "blk:base.end",
      text: "OVER",
      height_mm: 6,
      box: { colour: "#202020" },
      at: { edge: "fin:chamfer.blk:base.end|blk:base.top", from_mm: -8 },
    }),
  ]);
  const r = over.decals[0];
  assert.equal(r.clipped, null, r.clipped ?? "");
  assert.ok(
    r.wrapped.some((n) => n === "blk:base.top"),
    `wrapped onto ${r.wrapped}`,
  );
  assert.ok(inkTexels(maps, over.baseColor, "blk:base.top") > 50);
  // on the end face: half covered or more (texels sampled by area: a stroke edge along the fold
  // lands at one partial coverage on a whole row), and still solid clear ink there
  assert.ok(inkTexels(maps, over.baseColor, "blk:base.end", 0.5) > 50);
  assert.ok(inkTexels(maps, over.baseColor, "blk:base.end") >= 35);
  // the old strength held another way: clear ink past the top (chamfer and end face) is 70 or more
  assert.ok(
    inkTexels(maps, over.baseColor, "fin:chamfer") +
      inkTexels(maps, over.baseColor, "blk:base.end") >=
      70,
  );
  // over an inner corner it stops: text across the pocket's rim stays on the top, not down its walls
  const rim = run(mesh, layout, maps, [
    decal("rim", {
      face: "blk:base.top",
      text: "RIM",
      height_mm: 10,
      box: { colour: "#202020" },
      at: { point: [0, 0.05, 0.012] },
    }),
  ]);
  let inside = 0;
  for (const n of maps.faceNames)
    if (/^(pk:|bs:|fin:chamfer\.pk|fin:chamfer\.bs)/.test(n))
      inside += inkTexels(maps, rim.baseColor, n);
  assert.equal(inside, 0, `ink inside the pocket: ${inside}`);
  assert.ok(inkTexels(maps, rim.baseColor, "blk:base.top") > 50);
});

test("round a cylinder: a band of text wraps more than half way round without tearing", () => {
  const f = run(rod, rodLayout, rodMaps, [
    decal("band", {
      face: "rod:round",
      text: "SERVICE LINE 04",
      height_mm: 5,
      at: { point: [0, 0.02, 0.05] },
    }),
  ]);
  const r = f.decals[0];
  // 15 mm radius: 94 mm round; the text is about 65 mm long
  assert.ok(r.size_mm[0] > 50, `${r.size_mm}`);
  assert.equal(r.clipped, null, r.clipped ?? "");
  // ink on the top and on both flanks down to below the axis
  let below = 0;
  for (let i = 0; i < rodMaps.size * rodMaps.size; i++)
    if (
      rodMaps.covered[i] &&
      isInk([...f.baseColor.slice(i * 4, i * 4 + 3)]) &&
      rodMaps.position[i * 3 + 1] < -0.003
    )
      below++;
  assert.ok(below > 40, `ink below the axis: ${below}`);
});

test("many at once: a row along an edge, numbers on a pattern's copies, the same decal on a list of faces", () => {
  const f = run(rod, rodLayout, rodMaps, [
    decal("num", {
      face: "rod:round",
      each: "rings",
      text: "{n:02}",
      height_mm: 3,
      at: { toward: [0, 1, 0], offset_mm: [0, 0] },
    }),
  ]);
  assert.equal(f.decals.length, 3);
  assert.deepEqual(
    f.decals.map((d) => d.what),
    ['text "01"', 'text "02"', 'text "03"'],
  );
  // each number sits on top, at its ring
  for (const d of f.decals) assert.ok(d.centre[1] > 0.014, `${d.centre}`);
  const zs = f.decals.map((d) => d.centre[2]);
  assert.ok(zs[0] < zs[1] && zs[1] < zs[2], `${zs}`);
  const g = run(mesh, layout, maps, [
    decal("labels", {
      face: "blk:base.left",
      text: "X",
      height_mm: 4,
      box: { colour: "#ffffff" },
      row: { count: 5, pitch_mm: 11, texts: ["A", "B", "C", "D", "E"] },
      at: {
        edge: "fin:chamfer.blk:base.bottom|blk:base.left",
        along_mm: 6,
        from_mm: 3,
      },
    }),
    decal("both", {
      faces: ["blk:base.start", "blk:base.end"],
      symbol: "warning",
      size_mm: [12, 10],
      at: { anchor: "bottom_right", offset_mm: [-3, 3] },
    }),
  ]);
  assert.equal(g.decals.filter((d) => d.id === "labels").length, 5);
  const lab = g.decals.filter((d) => d.id === "labels");
  // 11 mm apart along the edge, all the same height above it
  for (let k = 1; k < 5; k++) {
    const dd = Math.hypot(
      ...[0, 1, 2].map((q) => lab[k].centre[q] - lab[k - 1].centre[q]),
    );
    assert.ok(Math.abs(dd - 0.011) < 0.0003, `pitch ${dd}`);
    assert.ok(Math.abs(lab[k].centre[1] - lab[0].centre[1]) < 1e-4);
  }
  assert.deepEqual(
    g.decals.filter((d) => d.id === "both").map((d) => d.face),
    ["blk:base.start", "blk:base.end"],
  );
});

test("hazard stripes round an opening and along an edge", () => {
  const f = run(mesh, layout, maps, [
    decal("haz", {
      face: "blk:base.top",
      stripes: {
        around: { name: "fin:chamfer.blk:base.top|pk:*" },
        width_mm: 5,
        stripe_mm: 3,
        angle: 45,
        colour2: "#141414",
      },
    }),
  ]);
  const r = f.decals[0];
  assert.match(
    r.what,
    /hazard stripes round the opening \(5 mm band, 3 mm stripes at 45 degrees\)/,
  );
  // ink and the second colour alternate in the band: both present, about half each
  let ink = 0,
    dark = 0;
  for (let i = 0; i < maps.size * maps.size; i++) {
    if (!maps.covered[i] || maps.faceNames[maps.face[i]] !== "blk:base.top")
      continue;
    const c = [...f.baseColor.slice(i * 4, i * 4 + 3)];
    if (isInk(c)) ink++;
    else if (c[0] < 40 && c[1] < 40) dark++;
  }
  assert.ok(
    ink > 300 && dark > 300 && Math.abs(ink - dark) / (ink + dark) < 0.3,
    `${ink} ${dark}`,
  );
  // along an edge: a strip of stripes, its near side on the edge
  const g = run(mesh, layout, maps, [
    decal("strip", {
      face: "blk:base.left",
      stripes: { stripe_mm: 4 },
      size_mm: [50, 6],
      at: { edge: "fin:chamfer.blk:base.bottom|blk:base.left", from_mm: 0 },
    }),
  ]);
  assert.equal(g.decals[0].clipped, null, g.decals[0].clipped ?? "");
  assert.ok(g.touched.strip > 1000);
});

test("placed through a picture's camera, and a close-up of the decal", () => {
  const cam = {
    view: "top" as const,
    mpp: 0.0002,
    origin_px: [400, 300] as [number, number],
  };
  const p = projectToPicture(cam, [0.01, 0.05, 0.04])!;
  const f = run(
    mesh,
    layout,
    maps,
    [
      decal("pin", {
        symbol: "disc",
        size_mm: [5, 5],
        at: { picture_px: p, guide: "top" },
      }),
    ],
    {
      cameras: { top: cam },
    },
  );
  const r = f.decals[0];
  assert.equal(r.face, "blk:base.top");
  assert.ok(
    Math.hypot(r.centre[0] - 0.01, r.centre[2] - 0.04) < 0.0003,
    `${r.centre}`,
  );
  const c = decalClose(r);
  assert.equal(c.views[0].el, 90);
  assert.ok(c.close.box[0][0] < 0.01 && c.close.box[1][0] > 0.01);
});

test("a decal whose face is gone is lost and kept, the rest still applies", () => {
  const f = run(mesh, layout, maps, [
    decal("gone", { face: "nope:top", text: "A", height_mm: 3 }),
    decal("here", {
      face: "blk:base.top",
      symbol: "ring",
      size_mm: [8, 8],
      at: { point: [0.02, 0.05, -0.04] },
    }),
  ]);
  assert.deepEqual(f.applied, ["here"]);
  assert.equal(f.lost[0].id, "gone");
  assert.match(f.lost[0].why, /face "nope:top"/);
});
