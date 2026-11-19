// Releasing the cached library instance (`releaseCad`, `cadBuilt`): the memory of a released
// instance is freed once nothing holds it, a held instance keeps working, an instance within its
// idle time stays the cached one, and a build on a new instance gives the same mesh bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import {
  cadBuilt,
  loadCad,
  releaseCad,
  type Cad,
} from "../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import { BLOCK_STEPS, hardDoc } from "../surface/solids.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const settle = async () => {
  for (let i = 0; i < 4; i++) {
    gc();
    await new Promise((r) => setTimeout(r, 20));
  }
};

async function blockHash(cad: Cad): Promise<string> {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(hardDoc("block", BLOCK_STEPS));
  assert.ok(r.ok, r.error?.message ?? "rebuild failed");
  const m = partMesh(cad, r.results.get("fin") as Part, 0.0002);
  rb.dispose();
  const h = createHash("sha256");
  for (const a of [m.positions, m.triangles, m.region])
    h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  h.update(JSON.stringify(m.regions));
  return h.digest("hex");
}

test("a released instance is freed once dropped, and a new instance builds the same bytes", async () => {
  let collected = 0;
  const fr = new FinalizationRegistry(() => collected++);
  const first = await (async () => {
    const cad = await loadCad();
    fr.register(cad, "first");
    const h = await blockHash(cad);
    await cadBuilt(cad, 0);
    return h;
  })();
  await settle();
  assert.equal(collected, 1, "the released instance was collected");
  const cad = await loadCad();
  assert.equal(await blockHash(cad), first);
});

test("a held instance keeps working after release; loadCad then gives a new one", async () => {
  const held = await loadCad();
  releaseCad();
  const next = await loadCad();
  assert.notEqual(next, held);
  assert.equal(await blockHash(held), await blockHash(next));
});

test("within its idle time the instance stays cached; after it, it is released", async () => {
  const a = await loadCad();
  await cadBuilt(a, 150);
  assert.equal(await loadCad(), a, "loadCad within the idle time keeps it");
  await cadBuilt(a, 50);
  await new Promise((r) => setTimeout(r, 120));
  assert.notEqual(await loadCad(), a, "released after the idle time");
});

test("cadBuilt on an instance that is not the cached one changes nothing", async () => {
  const cached = await loadCad();
  const other = await cached.sibling();
  await cadBuilt(other, 0);
  assert.equal(await loadCad(), cached);
});
