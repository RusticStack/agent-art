// A thin tube pierced by 24 round holes. The unwrap keeps its round face and its bore one chart
// each (the holes inner loops of the chart), and the detail bake keeps its rays within the plain
// tube's own room, so a wide cage never bakes the far wall through a hole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { bakeDetail } from "../../../src/core3d/surface/detail.ts";
import { unwrap, unwrapLine } from "../../../src/core3d/surface/unwrap.ts";

const cad = await loadCad();
const op = (
  id: string,
  kind: string,
  params: unknown,
  inputs: string[] = [],
  stage = "form",
) => ({
  id,
  kind,
  solid: "w",
  stage: stage as never,
  params: params as JsonObject,
  inputs,
  names: [],
});
// 24 mm across, bored 21 mm (a 1.5 mm wall), 66 mm long; four staggered rings of six 5 mm holes
const tube = op("tube", "turned", {
  axis: [
    [0, 0, 0],
    [0, 0, 0.066],
  ],
  stations: [
    { at: 0, d: 0.024 },
    { at: 0.066, d: 0.024 },
  ],
  segments: [{ bore: { d: 0.021 } }],
});
const steps = [tube];
let prev = "tube";
for (let k = 0; k < 4; k++) {
  steps.push(
    op(
      `h${k}`,
      "windows",
      {
        on: "tube:seg0.round",
        count: 6,
        width: 0.005,
        length: 0.005,
        ends: "round",
        station: 0.012 + k * 0.014,
        angle: k % 2 ? 30 : 0,
      },
      [prev],
      "features",
    ),
  );
  prev = `h${k}`;
}
steps.push(
  op(
    "fin",
    "finish",
    { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer" }] },
    [prev],
    "finish",
  ),
);
const build = async (s: typeof steps) => {
  const doc = addOps(
    createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc,
    s,
  ).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  return partMesh(cad, r.results.get(s[s.length - 1]!.id) as Part, 0.0003, 0.5);
};

test("a perforated tube: its round face and its bore are one chart each, the holes inside", async () => {
  const mesh = await build(steps);
  const l = unwrap(mesh, { size: 1024 });
  const per = (name: string) =>
    l.charts.filter((c) => mesh.regions[c.region]!.name === name).length;
  assert.equal(per("tube:seg0.round"), 1, unwrapLine(l));
  assert.equal(per("tube:seg0.bore"), 1, unwrapLine(l));
  assert.match(
    unwrapLine(l),
    /2 pierced round faces unrolled whole \(holes inside one chart\)/,
  );
  // an exact unroll: the round face's chart is as long round as the tube is
  assert.ok(l.stats.worstStretch < 1.1, `${l.stats.worstStretch}`);
});

test("the detail bake keeps its rays within the hollow tube's wall", async () => {
  const high = await build(steps.slice(0, -1));
  const low = await build([tube]);
  const layout = unwrap(low, { density: 4000 });
  const deep = (d: ReturnType<typeof bakeDetail>) => {
    let n = 0;
    for (let i = 0; i < d.height.length; i++)
      if (d.id[i]! >= 0 && Math.abs(d.height[i]!) > 0.0017) n++;
    return n;
  };
  // a 30 mm cage on a 1.5 mm wall: without the limit rays pass the holes and bake the far side
  const plain = bakeDetail(low, high, {
    layout,
    occlusion: false,
    cage_mm: 30,
    wall_mm: false,
  });
  assert.ok(deep(plain) > 100, `${deep(plain)}`);
  const kept = bakeDetail(low, high, {
    layout,
    occlusion: false,
    cage_mm: 30,
  });
  assert.equal(deep(kept), 0);
  assert.ok(kept.largest_mm <= 1.6, `${kept.largest_mm}`);
  assert.match(
    kept.text,
    /cage kept within the plain body's room \(wall_mm "measure", the default\): \d+ texels reach inward only to the wall's other side/,
  );
  // a stated wall
  const stated = bakeDetail(low, high, {
    layout,
    occlusion: false,
    cage_mm: 30,
    wall_mm: 1.5,
  });
  assert.match(stated.text, /cage inward kept to the stated wall of 1\.5 mm/);
});
