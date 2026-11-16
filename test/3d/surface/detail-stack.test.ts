// The baked detail in the layer stack and in the document: a `baked` layer lays the detail's normal
// map (relief layers over it), puts its occlusion in place of the plain bake's and keeps its height for export; a fill
// with a `baked` mask colours a groove floor; a stack without a baked layer is byte for byte what
// it was; one document gives the detailed and the plain build (`plainDoc`), and evaluating the
// plain mesh with the detailed one bakes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { bakeDetail } from "../../../src/core3d/surface/detail.ts";
import { plainDoc } from "../../../src/core3d/surface/detail-doc.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import {
  addLayers,
  evaluateSurface,
  setDetail,
  setUnwrap,
} from "../../../src/core3d/surface/statements.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { flat, slab } from "./detailshapes.ts";
import { BLOCK_STEPS, hardDoc } from "./solids.ts";

const GROOVES = [
  { op: "grv", x: -0.004, width: 0.002, depth: 0.001 },
  { op: "deep", x: 0.004, width: 0.002, depth: 0.002 },
];

function setup() {
  const low = flat();
  const high = slab(GROOVES);
  const layout = unwrap(low, { size: 256 });
  const b = bake(low, layout, { occlusion: false });
  const detail = bakeDetail(low, high, { layout, occlusion: { rays: 16 } });
  const at = (x: number, z: number) => {
    let best = -1,
      bd = Infinity;
    for (let i = 0; i < b.size * b.size; i++) {
      if (!b.covered[i]) continue;
      const d = Math.hypot(b.position[i * 3] - x, b.position[i * 3 + 2] - z);
      if (d < bd) ((bd = d), (best = i));
    }
    return best;
  };
  return { low, high, layout, b, detail, at };
}

const BASE: LayerSpec[] = [
  { id: "all", kind: "fill", colour: "#808080", roughness: 0.5 },
];

test("baked layer: normal, occlusion in place, height kept, colour and roughness per baked face", () => {
  const { low, layout, b, detail, at } = setup();
  const layers: LayerSpec[] = [
    ...BASE,
    { id: "detail", kind: "baked" },
    {
      id: "floor",
      kind: "fill",
      mask: { baked: { face: "deep:groove_floor" } },
      colour: "#c00000",
      roughness: 0.9,
    },
    {
      id: "walls",
      kind: "fill",
      mask: { baked: { detail: true, face: "grv:groove_wall" } },
      colour: "#0000c0",
    },
  ];
  const f = compose(low, layout, b, layers, { detail });
  assert.deepEqual(f.lost, []);
  const deep = at(0.004, 0),
    shallow = at(-0.004, 0),
    top = at(0, 0.003);
  // colour and roughness on the deep floor only
  assert.deepEqual(
    [...f.baseColor.subarray(deep * 4, deep * 4 + 3)],
    [192, 0, 0],
  );
  assert.deepEqual(
    [...f.baseColor.subarray(top * 4, top * 4 + 3)],
    [128, 128, 128],
  );
  assert.deepEqual(
    [...f.baseColor.subarray(shallow * 4, shallow * 4 + 3)],
    [128, 128, 128],
  );
  assert.equal(f.metallicRoughness[deep * 4 + 1], Math.round(0.9 * 255));
  // the shallow groove's walls are blue: some texels
  let blue = 0;
  for (let i = 0; i < f.size * f.size; i++)
    if (f.baseColor[i * 4 + 2] === 192 && f.baseColor[i * 4] === 0) blue++;
  assert.ok(blue > 10, `${blue} wall texels`);
  // the normal map is the baked one; the detail's occlusion in place of the plain bake's
  assert.ok(f.normal, "no normal map");
  let tilted = 0;
  for (let i = 0; i < f.size * f.size; i++)
    if (
      Math.abs(f.normal![i * 4] - 128) + Math.abs(f.normal![i * 4 + 1] - 128) >
      20
    )
      tilted++;
  assert.ok(tilted > 20, `${tilted} tilted`);
  assert.ok(f.metallicRoughness[deep * 4] < f.metallicRoughness[top * 4] - 20);
  assert.ok(Math.abs(f.bakedHeight![deep] + 0.002) < 5e-5);
  const line = f.effects.find((e) => e.startsWith("baked detail"))!;
  assert.match(
    line,
    /baked detail \(detail\): its normal map on \d+ tilted texels; its occlusion in place of the plain bake's where it applies \(cast against the whole detailed mesh\); its height kept for export in Flattened\.bakedHeight \(up to 2\.00 mm\)/,
  );
});

test("baked layer: relief layers lie over the baked normal; old stacks unchanged; missing detail is lost with the call", () => {
  const { low, layout, b, detail } = setup();
  const relief: LayerSpec = {
    id: "ribs",
    kind: "pattern",
    on: { region: "slab" },
    pattern: { type: "ribs", scale_mm: 1.5, depth_mm: 0.3 },
    colour: "#808080",
  } as LayerSpec;
  const only = compose(low, layout, b, [...BASE, relief], {});
  const both = compose(
    low,
    layout,
    b,
    [...BASE, { id: "d", kind: "baked" }, relief],
    { detail },
  );
  assert.match(both.effects.join("\n"), /relief layers laid over it on \d+/);
  // where the baked detail is flat (the open top), the combined normal is the relief's own
  let same = 0,
    differ = 0;
  for (let i = 0; i < only.size * only.size; i++) {
    if (!b.covered[i]) continue;
    const bn = detail.normal;
    if (Math.abs(bn[i * 4] - 128) > 1 || Math.abs(bn[i * 4 + 1] - 128) > 1)
      continue;
    const d =
      Math.abs(only.normal![i * 4] - both.normal![i * 4]) +
      Math.abs(only.normal![i * 4 + 1] - both.normal![i * 4 + 1]);
    if (d <= 2) same++;
    else differ++;
  }
  assert.ok(
    same > 1000 && differ < same * 0.01,
    `same ${same}, differ ${differ}`,
  );
  // a stack without a baked layer is unchanged by a detail given to it
  const a = compose(low, layout, b, [...BASE, relief], {});
  const c = compose(low, layout, b, [...BASE, relief], { detail });
  assert.deepEqual(Buffer.from(a.baseColor), Buffer.from(c.baseColor));
  assert.deepEqual(
    Buffer.from(a.metallicRoughness),
    Buffer.from(c.metallicRoughness),
  );
  assert.deepEqual(Buffer.from(a.normal!), Buffer.from(c.normal!));
  assert.equal(c.bakedHeight, null);
  // no detail given: the baked layer is lost, the reply says how to give it
  const lost = compose(
    low,
    layout,
    b,
    [...BASE, { id: "d", kind: "baked" }],
    {},
  );
  assert.match(
    lost.lost[0].why,
    /reads the baked detail, but none is given: bake it with bakeDetail\(plainMesh, detailedMesh, \{ layout \}\)/,
  );
});

test("one document, two builds: plainDoc drops the detail statements, the build follows, evaluate bakes", async () => {
  // the test block: the end pocket and the boss on the top pocket's floor are detail
  const doc = hardDoc("blk", BLOCK_STEPS as never);
  const p = plainDoc(doc, ["pk2", "bs"]);
  assert.deepEqual(
    p.doc.ops.map((o) => [o.id, o.inputs]),
    [
      ["blk", []],
      ["pk", ["blk"]],
      ["fin", ["pk"]],
    ],
  );
  assert.match(
    p.text,
    /detail: the plain build drops pk2 \(pocket; its takers take pk\), bs \(boss; its takers take pk\)/,
  );
  assert.throws(
    () => plainDoc(doc, ["nope"]),
    /"nope" is neither a statement nor "<statement>\.<key>"; statements: blk, pk, pk2, bs, fin/,
  );
  assert.throws(
    () => plainDoc(doc, ["blk.ridges"]),
    /statement "blk" has no "ridges" in its params \(it has blocks\)/,
  );
  // a detail inside a statement's params
  const q = plainDoc(doc, ["fin.rules"]);
  assert.equal(
    "rules" in (q.doc.ops.find((o) => o.id === "fin")!.params as object),
    false,
  );
  assert.ok(
    "rules" in (doc.ops.find((o) => o.id === "fin")!.params as object),
    "the document itself is not changed",
  );
  // both builds
  const cad = await loadCad();
  const build = async (d: typeof doc) => {
    const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
    const r = await rb.rebuild(d);
    if (!r.ok) throw new Error(r.error?.message);
    const m = partMesh(cad, r.results.get("fin") as Part, 0.0002);
    rb.dispose();
    return m;
  };
  const high = await build(doc);
  const low = await build(p.doc);
  assert.ok(high.regions.some((r) => r.name.startsWith("bs:")));
  assert.ok(
    !low.regions.some(
      (r) => r.name.startsWith("bs:") || r.name.startsWith("pk2:"),
    ),
  );
  // the statement in the document, evaluated on the plain mesh with the detailed one
  let d = setDetail(doc, {
    features: ["pk2", "bs"],
    cage_mm: 6,
    occlusion: { rays: 8 },
  }).doc;
  d = setUnwrap(d, { size: 512 }, { occlusion: false }).doc;
  d = addLayers(d, [
    { id: "paint", kind: "fill", colour: "#7a7f86" },
    { id: "detail", kind: "baked" },
    {
      id: "bossy",
      kind: "fill",
      mask: { baked: { region: "bs" } },
      colour: "#d0a040",
    },
  ]).doc;
  assert.throws(() => setDetail(doc, { features: ["zz"] }), /"zz" is neither/);
  const r = evaluateSurface(d, low, { high });
  assert.deepEqual(r.maps.lost, []);
  assert.match(
    r.reply,
    /bake detail: 512 x 512 texels .* covered, \d+ with no hit within the cage of 6 mm/,
  );
  assert.match(r.reply, /pairs: blk <- blk \(by name\)/);
  assert.match(
    r.reply,
    /keep as geometry \(deeper than 1\.5 mm.*\): .*(pk2|bs)/,
  );
  let gold = 0;
  for (let i = 0; i < r.maps.size * r.maps.size; i++)
    if (
      r.maps.baseColor[i * 4] === 0xd0 &&
      r.maps.baseColor[i * 4 + 2] === 0x40
    )
      gold++;
  assert.ok(gold > 20, `${gold} boss texels coloured`);
  // a second evaluation reuses the bake
  const again = evaluateSurface(d, low, { high });
  assert.match(again.reply, /bake detail: cached \(memory\)/);
  void createDoc;
});

test("baked layer: the detail's occlusion replaces the plain bake's, never multiplied (a cavity counted once)", () => {
  const { low, layout, detail, at } = setup();
  // the plain bake with occlusion: the detailed mesh already holds what closes the plain surface in
  const lo = bake(low, layout, { occlusion: { rays: 16 } });
  const f = compose(
    low,
    layout,
    lo,
    [...BASE, { id: "detail", kind: "baked" }],
    { detail },
  );
  const half = compose(
    low,
    layout,
    lo,
    [...BASE, { id: "detail", kind: "baked", baked: { occlusion: 0.5 } }],
    { detail },
  );
  for (const i of [at(0.004, 0), at(-0.004, 0), at(0, 0.003)]) {
    const d = 255 * detail.occlusion![i];
    assert.ok(
      Math.abs(f.metallicRoughness[i * 4] - d) <= 1,
      `full strength: the detail's ${d.toFixed(1)}, got ${f.metallicRoughness[i * 4]}`,
    );
    const l = 255 * lo.occlusion![i];
    const want = l * 0.5 + d * 0.5;
    assert.ok(
      Math.abs(half.metallicRoughness[i * 4] - want) <= 1.5,
      `half strength: ${want.toFixed(1)}, got ${half.metallicRoughness[i * 4]}`,
    );
  }
});
