// Gloves with a shell per digit: each finger's cloth stays within its share of the room to the
// next finger, so two fingers' shells meet in contact instead of crossing; palm, back and digit
// panels; a knuckle guard. Held in the hand poses with the fix and the skin giving way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../src/core3d/human/wear/soft.ts";
import { KIT } from "../../../src/core3d/human/wear/kit.ts";
import {
  allPoses,
  compressBody,
  fitCheck,
  fixFit,
} from "../../../src/core3d/human/wear/fit.ts";

for (const sex of ["male", "female"] as const)
  test(`a glove on the ${sex} base: clear at rest, 0 to 2 crossings in the hold`, () => {
    const body = wearBody(sex);
    const poses = allPoses(body);
    const raw = buildSoft(body, KIT.glove);
    assert.ok(raw.panels.includes("palm") && raw.panels.includes("ring"));
    assert.match(raw.reply, /knuckle_guard 75 x 30 mm/);
    const g = fixFit(body, raw, { poses }).piece;
    const c = compressBody(body, [g], { poses });
    const r = fitCheck(c.body, g, [], poses);
    const at = (p: string) => r.poses.find((x) => x.pose === p)!.crossBody;
    assert.equal(at("rest"), 0, "rest");
    assert.ok(at("hold") <= 2, `hold ${at("hold")}`);
    if (sex === "male")
      assert.ok(at("rifle hold") <= 2, `rifle hold ${at("rifle hold")}`);
  });

test("without the room per digit the glove's fingers cross the next finger at rest", () => {
  const body = wearBody("female");
  const mitt = buildSoft(body, { ...KIT.glove, room: undefined });
  const shells = buildSoft(body, KIT.glove);
  const n = (p: typeof mitt) => fitCheck(body, p, [], []).poses[0].crossBody;
  assert.ok(n(mitt) > n(shells), `${n(mitt)} -> ${n(shells)}`);
});
