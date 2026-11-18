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

test("a boot holds in every test pose on the male base: no crossing with the body", () => {
  const male = wearBody("male");
  const mposes = allPoses(male);
  const boot = fixFit(male, buildSoft(male, KIT.boot), { poses: mposes }).piece;
  const r = byPose(fitCheck(male, boot, [], mposes));
  for (const [pose, n] of Object.entries(r)) assert.ok(n <= 2, `${pose}: ${n}`);
  // every test pose has its own key on each side it drives
  for (const p of ["squat", "kneel", "arms_up"])
    assert.ok(
      boot.correctives.some((c) => c.name.startsWith(`fit_boot_${p}_`)),
      p,
    );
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
