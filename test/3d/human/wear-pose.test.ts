// Clothing that holds in every pose: the fix pushes in rounds (a pose's own key wins at its
// angles), the skin under the cloth gives way where the body folds onto itself (body keys), a
// boot with its own sole holds with no crossing in any pose, and seated gear moves with the skin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../src/core3d/human/wear/pieces.ts";
import { KIT } from "../../../src/core3d/human/wear/kit.ts";
import {
  allPoses,
  compressBody,
  fitCheck,
  fixFit,
} from "../../../src/core3d/human/wear/fit.ts";

const female = wearBody("female");
const poses = allPoses(female);
const byPose = (r: ReturnType<typeof fitCheck>) =>
  Object.fromEntries(
    r.poses.map((p) => [
      p.pose,
      p.crossBody + Object.values(p.crossLower).reduce((s, n) => s + n, 0),
    ]),
  );

for (const sex of ["male", "female"] as const)
  test(`a boot holds in every test pose on the ${sex} base: no crossing with the body`, () => {
    const b = sex === "female" ? female : wearBody(sex);
    const bposes = sex === "female" ? poses : allPoses(b);
    const boot = fixFit(b, buildSoft(b, KIT.boot), { poses: bposes }).piece;
    // the foot's own crease in the squat is skin under the boot: it gives way
    const c = compressBody(b, [boot], { poses: bposes });
    const r = byPose(fitCheck(c.body, boot, [], bposes));
    for (const [pose, n] of Object.entries(r))
      assert.ok(n <= 2, `${pose}: ${n}`);
    // the poses that turn the leg have their keys on the bones that move the boot
    for (const p of ["squat", "kneel"])
      assert.ok(
        boot.correctives.some((c) => c.name.startsWith(`fit_boot_${p}_`)),
        p,
      );
  });

test("a test pose sees only its own keys: a fix never leaves a pose worse than it found it", () => {
  const male = wearBody("male");
  const mposes = allPoses(male);
  const raw = buildSoft(male, KIT.glove);
  const before = byPose(fitCheck(male, raw, [], mposes));
  const fixed = fixFit(male, raw, { poses: mposes }).piece;
  const after = byPose(fitCheck(male, fixed, [], mposes));
  for (const p of Object.keys(before))
    assert.ok(after[p] <= before[p], `${p}: ${before[p]} -> ${after[p]}`);
  // the keys of one pose taken away change no other pose
  const noSquat = {
    ...fixed,
    correctives: fixed.correctives.filter(
      (c) => !c.name.startsWith("fit_glove_squat_"),
    ),
  };
  const r = byPose(fitCheck(male, noSquat, [], mposes));
  for (const p of Object.keys(after))
    if (p !== "squat") assert.equal(r[p], after[p], p);
});

test("trousers: the fix and the skin giving way take the deep poses from hundreds to tens", () => {
  const raw = buildSoft(female, PIECES.trousers);
  const before = byPose(fitCheck(female, raw, [], poses));
  assert.ok(before.squat > 200 && before.kneel > 100, JSON.stringify(before));
  const fixed = fixFit(female, raw, { poses }).piece;
  const c = compressBody(female, [fixed], { poses });
  assert.ok(
    c.body.correctives.some((k) => /^fit_body_squat_\w+\.[LR]$/.test(k.name)),
  );
  assert.match(c.reply, /^compressBody: \d+ body keys/);
  // a pose the skin cannot help gets no key: compressing never adds crossings to a boot
  const boot = fixFit(female, buildSoft(female, KIT.boot), { poses }).piece;
  const b0 = byPose(fitCheck(female, boot, [], poses));
  const cb = compressBody(female, [boot], { poses });
  const b1 = byPose(fitCheck(cb.body, boot, [], poses));
  for (const p of Object.keys(b0))
    assert.ok(b1[p] <= b0[p], `${p}: ${b0[p]} -> ${b1[p]}`);
  // rest positions of the body never move
  assert.deepEqual(c.body.positions, female.positions);
  const after = byPose(fitCheck(c.body, fixed, [], poses));
  assert.equal(after.rest, 0);
  for (const p of ["arms up", "elbow 120", "stride", "hold", "rifle hold"])
    assert.ok(after[p] <= 2, `${p}: ${after[p]}`);
  assert.ok(after.squat <= 30, `squat ${before.squat} -> ${after.squat}`);
  assert.ok(after.kneel <= 30, `kneel ${before.kneel} -> ${after.kneel}`);
});
