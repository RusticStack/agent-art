// Rigid wearables (hard-surface bodies bound wholly to one bone, never bending) and the hide mask
// (body faces under the pieces left out of the export, with a margin, checked for holes in poses).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../src/core3d/human/wear/pieces.ts";
import { buildRigid, RIGID } from "../../../src/core3d/human/wear/rigid.ts";
import { FIT_POSES, fitCheck } from "../../../src/core3d/human/wear/fit.ts";
import { hideMask, holes } from "../../../src/core3d/human/wear/hide.ts";
import { INFLUENCES } from "../../../src/core3d/rig/weights.ts";

const body = wearBody("female");

test("a rigid guard: one bone, closed, clear of the forearm at elbow 120", async () => {
  const cad = await loadCad();
  const p = buildRigid(cad, body, RIGID.forearm_guard);
  const bone = body.skeleton.byName.get("forearm.L");
  for (let v = 0; v < p.positions.length / 3; v++) {
    assert.equal(p.weights.joints[v * INFLUENCES], bone);
    assert.equal(p.weights.shares[v * INFLUENCES], 1);
  }
  assert.match(p.reply, /closed; rest clearance min/);
  const r = fitCheck(
    body,
    p,
    [],
    FIT_POSES.filter((x) => x.name === "elbow 120"),
  );
  for (const x of r.poses) {
    assert.equal(x.crossBody, 0, x.pose);
    assert.ok(x.clearanceMin > 0.003, `${x.pose} ${x.clearanceMin}`);
  }
});

test("a block at a mount stands clear of the body; an unknown bone is refused with names", async () => {
  const cad = await loadCad();
  const p = buildRigid(cad, body, RIGID.buckle);
  assert.ok(p.facts.clearanceMin > 0.002, `${p.facts.clearanceMin}`);
  assert.throws(
    () => buildRigid(cad, body, { ...RIGID.buckle, bone: "belt" }),
    /no bone "belt"; e\.g\. forearm\.L/,
  );
});

test("the hide mask hides covered skin with a margin and opens no hole at rest", () => {
  const shirt = buildSoft(body, PIECES.tshirt);
  const mask = hideMask(body, [shirt], { margin: 0.03 });
  assert.ok(mask.count > 100, `hidden ${mask.count}`);
  // the margin: no hidden face shares a corner with a face left showing that is not covered
  const loose = hideMask(body, [shirt], { margin: 0 });
  assert.ok(loose.count >= mask.count);
  const [rest] = holes(body, [shirt], mask, [
    { name: "rest", pose: { name: "rest", bones: {} }, driver: "hips" },
  ]);
  assert.equal(rest.holes, 0);
  assert.match(mask.reply, /body faces hidden under tshirt/);
});
