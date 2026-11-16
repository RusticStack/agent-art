// Decals on named faces that meet, split or are renamed. A decal given a list of faces and a point
// lands once, on the listed face nearest the point. A decal over the seam between two faces of
// one body is carried across it (or, kept on its face, the reply says how much was clipped). A
// decal naming a face that facets renamed is found by its point on the body's new face, and one
// that cannot be found is NOT PLACED with a message, never dropped silently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { decalLines } from "../../../src/core3d/surface/decal.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";

const cad = await loadCad();
const op = (
  id: string,
  kind: string,
  params: unknown,
  inputs: string[] = [],
) => ({
  id,
  kind,
  solid: "w",
  stage: "form" as never,
  params: params as JsonObject,
  inputs,
  names: [],
});
// a plate whose top folds 6 degrees in the middle (two faces, one seam), and a rod faceted 8 ways
const doc = addOps(
  createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc,
  [
    op("b", "profile", {
      outline: {
        start: [0, 0],
        segments: [
          { to: [0.12, 0] },
          { to: [0.12, 0.03] },
          { to: [0.06, 0.0363], name: "top_b" },
          { to: [0, 0.03], name: "top_a" },
        ],
        close: true,
      },
      plane: "left",
      width: 0.02,
    }),
    op("r", "turned", {
      axis: [
        [0, 0.06, 0],
        [0, 0.06, -0.1],
      ],
      stations: [
        { at: 0, r: 0.01 },
        { at: 0.1, r: 0.01 },
      ],
      segments: [{ facets: 8 }],
    }),
    op("all", "union", {}, ["b", "r"]),
  ],
).doc;
const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
const mesh = partMesh(cad, r.results.get("all") as Part);
const layout = unwrap(mesh, { density: 3000 });
const maps = bake(mesh, layout, { occlusion: false });
const run = (decal: Record<string, unknown>) =>
  compose(
    mesh,
    layout,
    maps,
    [{ id: "mark", kind: "decal", colour: "#e6281e", decal } as LayerSpec],
    {},
    { colour: "#808080" },
  );
const names = mesh.regions.map((x) => x.name);

test("a list of faces with a point: one copy, on the face nearest the point", () => {
  assert.ok(
    names.includes("b:top_a") && names.includes("b:top_b"),
    names.join(),
  );
  const f = run({
    faces: ["b:top_a", "b:top_b"],
    symbol: "ring",
    size_mm: [8, 8],
    // over the back half of the top (u 90 mm): top_b
    at: { point: [0.01, 0.034, -0.09] },
  });
  assert.deepEqual(f.lost, []);
  assert.equal(f.decals.length, 1, decalLines(f.decals).join("\n"));
  assert.equal(f.decals[0]!.face, "b:top_b");
  assert.match(
    decalLines(f.decals).join("\n"),
    /one copy on "b:top_b", the nearest of the 2 faces listed to its place/,
  );
});

test("a decal over the seam is carried across it; kept on its face the reply says how much was clipped", () => {
  const stripe = {
    face: "b:top_a",
    text: "SE",
    height_mm: 6,
    at: { point: [0, 0.0363, -0.06] },
  };
  const across = run(stripe);
  const d = across.decals[0]!;
  assert.equal(d.clipped, null, decalLines(across.decals).join("\n"));
  assert.deepEqual(d.wrapped, ["b:top_b"]);
  const kept = run({ ...stripe, wrap: false });
  const k = kept.decals[0]!;
  assert.match(k.clipped ?? "", /^\d+ % of the ink did not land/);
  const pct = Number(/^(\d+)/.exec(k.clipped!)![1]);
  assert.ok(pct > 30 && pct < 70, k.clipped!);
  // both faces listed, wrap false: one copy across the two, nothing clipped
  const both = run({
    ...stripe,
    face: undefined,
    faces: ["b:top_a", "b:top_b"],
    wrap: false,
  });
  assert.equal(both.decals.length, 1);
  assert.equal(
    both.decals[0]!.clipped,
    null,
    decalLines(both.decals).join("\n"),
  );
});

test("a face renamed by facets is found by the decal's point; one that cannot be found is NOT PLACED", () => {
  // the rod's round face is gone: its 8 facets carry new names
  assert.ok(!names.includes("r:seg0.round"));
  const f = run({
    face: "r:seg0.round",
    text: "9",
    height_mm: 5,
    at: { point: [0, 0.0703, -0.05] },
  });
  assert.deepEqual(f.lost, []);
  assert.equal(f.decals.length, 1);
  const on = f.decals[0]!.face;
  assert.ok(on.startsWith("r:") && on !== "r:seg0.round", on);
  // the top facet: its centre is over the rod
  assert.ok(f.decals[0]!.centre[1] > 0.069, `${f.decals[0]!.centre}`);
  assert.match(
    decalLines(f.decals).join("\n"),
    /face "r:seg0\.round" is gone \(renamed by facets or zones, or cut away\); the face of "r" at its point is "r:[^"]+" \([\d.]+ mm\): placed there/,
  );
  // no point and no old place: not placed, and the reply says so
  const g = run({ face: "r:seg0.round", text: "9", height_mm: 5 });
  assert.equal(g.decals.length, 0);
  assert.equal(g.lost.length, 1);
  assert.match(
    g.lost[0]!.why,
    /decal "mark" is NOT PLACED: face "r:seg0\.round" is gone \(near by spelling: .*no point to find it by\)/,
  );
});
