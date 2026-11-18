// The fit check of a wearable in the test poses (clearance, crossings with the body and the
// layers under it) and the fix: corrective keys of the pose on the piece.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../src/core3d/human/wear/pieces.ts";
import {
  FIT_POSES,
  fitCheck,
  fixFit,
} from "../../../src/core3d/human/wear/fit.ts";

const body = wearBody("female");

test("the fit check reports every test pose; fixFit lowers the squat's crossings with keys", () => {
  const p = buildSoft(body, PIECES.trousers);
  const before = fitCheck(body, p);
  assert.deepEqual(
    before.poses.map((x) => x.pose),
    ["rest", ...FIT_POSES.map((x) => x.name)],
  );
  const squat = (r: typeof before) => r.poses.find((x) => x.pose === "squat")!;
  assert.equal(before.poses[0].crossBody, 0, "clear at rest");
  assert.ok(
    squat(before).crossBody > 20,
    `squat before ${squat(before).crossBody}`,
  );
  const fx = fixFit(body, p, {
    poses: FIT_POSES.filter((x) => x.name === "squat"),
  });
  assert.ok(
    fx.piece.correctives.some((c) =>
      /^fit_trousers_squat_\w+\.[LR]$/.test(c.name),
    ),
  );
  const after = fitCheck(body, fx.piece);
  assert.ok(
    squat(after).crossBody < squat(before).crossBody / 2,
    `squat ${squat(before).crossBody} -> ${squat(after).crossBody}`,
  );
  assert.ok(squat(after).clearanceMin > squat(before).clearanceMin);
  assert.match(after.reply, /squat: clearance min/);
});

test("a piece over another: crossings with the layer under it are counted", () => {
  const shirt = buildSoft(body, PIECES.tshirt);
  const cloak = buildSoft(body, PIECES.cloak_hood_up, [shirt]);
  const r = fitCheck(body, cloak, [shirt], []);
  assert.equal(r.poses.length, 1);
  assert.equal(
    r.poses[0].crossLower.tshirt,
    0,
    "pushed out over the shirt at rest",
  );
  assert.equal(r.poses[0].crossBody, 0);
});
