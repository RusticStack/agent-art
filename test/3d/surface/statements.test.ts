// Surface statements in the document: added, patched and removed by id; evaluated on the rebuilt
// mesh; a layer edit reuses the cached unwrap and bake; after a geometry change that removes the
// boss, the layers naming the boss are lost and named, the others kept; body owners from the
// recipe put feature faces on their body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import {
  patchOps,
  Rebuilder,
  removeOps,
} from "../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import {
  addLayers,
  evaluateSurface,
  patchLayers,
  removeLayers,
  setUnwrap,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { BLOCK_STEPS, hardDoc } from "./solids.ts";

const cad = await loadCad();
async function meshOf(doc: AssetDoc, last: string) {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(r.error?.message ?? "rebuild failed");
  const m = partMesh(cad, r.results.get(last) as Part, 0.0002);
  rb.dispose();
  return m;
}

test("statements: add, evaluate, cached re-evaluation, geometry change loses only what is gone", async () => {
  let doc = hardDoc("blockdoc", BLOCK_STEPS);
  doc = setUnwrap(doc, { density: 1500 }, { occlusion: { rays: 4 } }).doc;
  doc = addLayers(doc, [
    { id: "paint", kind: "fill", on: { body: "blk" }, colour: "#406080" },
    { id: "bossy", kind: "fill", on: { region: "bs" }, colour: "#c0a000" },
    {
      id: "badge",
      kind: "stamp",
      face: "bs:top",
      shape: "disc",
      size: 0.004,
      colour: "#ff0000",
    },
  ]).doc;
  doc = addLayers(doc, [{ id: "under", kind: "fill", colour: "#222222" }], {
    before: "paint",
  }).doc;
  assert.deepEqual(
    (doc.surface as { layers: { id: string }[] }).layers.map((l) => l.id),
    ["under", "paint", "bossy", "badge"],
  );
  const cache = new SurfaceCache();
  const m1 = await meshOf(doc, "fin");
  const r1 = evaluateSurface(doc, m1, {}, cache);
  assert.match(
    r1.reply,
    /^surface: 0 materials, 4 of 4 layers on \d+ x \d+ texels at 1500 texels\/m/,
  );
  assert.equal(r1.maps.lost.length, 0);
  // with the recipe's owners the pocket and boss faces belong to the block's body
  const pkFloor = r1.bake.faceNames.indexOf("pk:floor");
  const i = r1.bake.face.findIndex(
    (f, k) => f === pkFloor && r1.bake.covered[k] > 0,
  );
  assert.equal(r1.bake.bodies[r1.bake.region[i]], "blk");
  assert.deepEqual(r1.bake.bodies, ["blk"]);

  // a layer edit: unwrap and bake come from the cache
  doc = patchLayers(doc, [
    { id: "paint", set: { colour: "#804020", roughness: 0.3 } },
  ]).doc;
  const r2 = evaluateSurface(doc, m1, {}, cache);
  assert.match(r2.reply, /unwrap: cached\nbake: cached/);
  assert.ok(r2.ms < r1.ms);

  // geometry change: the boss goes; its two layers are lost and named, the rest kept
  doc = patchOps(doc, [{ id: "fin", inputs: ["pk2"] }]).doc;
  doc = removeOps(doc, ["bs"]).doc;
  const m2 = await meshOf(doc, "fin");
  const r3 = evaluateSurface(doc, m2, {}, cache);
  assert.match(
    r3.reply,
    /^surface: 2 layers LOST after the geometry change, kept in the document: bossy \(region "bs" in layer "bossy" is gone/,
  );
  // P2.40: a face that is gone and has no face of its body within 5 mm is NOT PLACED, with the reason
  assert.match(
    r3.reply,
    /badge \(layer "badge" is NOT PLACED: face "bs:top" is gone .*no face of "bs" lies within 5 mm of its old place/,
  );
  assert.deepEqual(r3.maps.applied, ["under", "paint"]);
  assert.doesNotMatch(r3.reply, /unwrap: cached/);
  // removing them clears the warning
  doc = removeLayers(doc, ["bossy", "badge"]).doc;
  assert.equal(evaluateSurface(doc, m2, {}, cache).maps.lost.length, 0);
  assert.throws(
    () => addLayers(doc, [{ id: "paint", kind: "fill", colour: "#fff" }]),
    /"paint" is there twice/,
  );
  assert.throws(
    () => patchLayers(doc, [{ id: "nope", set: {} }]),
    /no surface layer "nope"/,
  );
});
