// Stated models: named corners in a frame fitted by landmarks, faces stated by hand, quads
// flattened to planes, mirrored across the midline, bends inside a zone only where a rule states
// them, raised pieces standing on their host, and the trooper set clear of the female body too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import {
  buildStated,
  type StatedSpec,
} from "../../../src/core3d/human/wear/armour/stated.ts";
import { buildStack } from "../../../src/core3d/human/wear/armour/stack.ts";
import { dressArmour } from "../../../src/core3d/human/wear/armour/sets.ts";
import {
  back_shell,
  back_blades,
  breast_plate,
  mantle,
} from "../../../src/core3d/human/wear/armour/trooper-torso.ts";
import {
  helmet_mask,
  helmet_trooper,
} from "../../../src/core3d/human/wear/armour/trooper-helmet.ts";

const male = wearBody("male");

test("a stated piece: planes flat within 8 mm, the mirror doubles the side corners, the reply names its rules", () => {
  const p = buildStated(male, breast_plate, []);
  const m = p.reply.match(
    /(\d+) corners stated \((\d+) with the mirror\), (\d+) planes/,
  );
  assert.ok(m, p.reply);
  const [stated, all] = [Number(m[1]), Number(m[2])];
  const mid = Object.keys(breast_plate.stated.points).filter((n) =>
    n.startsWith("m_"),
  ).length;
  assert.equal(all, mid + 2 * (stated - mid));
  const flat = Number(p.reply.match(/planes flat within ([\d.]+) mm/)![1]);
  assert.ok(flat <= 8, p.reply);
  assert.match(p.reply, /more where stated: the pectoral planes turn/);
  assert.match(p.reply, /nearest body point 1\d\.\d mm/);
  // mirrored corners are true mirrors across x = 0 of the frame
  const at = (n: string) => p.stated.P[p.stated.names.indexOf(n)];
  const [a, b] = [at("p7"), at("R.p7")];
  const ox = (at("m_p6")[0] + at("m_p9")[0]) / 2; /* the midline in world x */
  assert.ok(Math.abs(a[0] - ox + (b[0] - ox)) < 0.004, `${a} ${b}`);
  assert.ok(Math.abs(a[1] - b[1]) < 0.004 && Math.abs(a[2] - b[2]) < 0.004);
});

test("a bend over 8 deg inside a zone is refused unless a rule states it", () => {
  assert.throws(
    () => buildStated(male, { ...breast_plate, folds: [] }, []),
    /bends over 8 deg inside a zone/,
  );
  assert.throws(
    () => buildStated(male, { ...helmet_trooper, folds: [] }, []),
    /bends over 8 deg inside a zone/,
  );
});

test("a push that would fling a corner past its limit is refused with the nearest body point", () => {
  const bad: StatedSpec = {
    ...back_shell,
    clear: { mm: 60, by: "push", regions: ["chest", "upper_back"] },
  };
  assert.throws(
    () => buildStated(male, bad, []),
    /would be pushed \d+ mm out to keep 60 mm from the body \(at most 30\)/,
  );
});

test("raised pieces stand on their host: the trooper back and helmet stacks build clear of each other", () => {
  const out = buildStack(male, [
    { spec: back_shell },
    { spec: back_blades, over: ["back_shell"] },
    { spec: helmet_trooper },
    { spec: helmet_mask, over: ["helmet_trooper"] },
  ]);
  assert.match(out[1].reply, /raised on back_shell/);
  assert.match(out[3].reply, /raised on helmet_trooper/);
  const m = buildStated(male, { ...mantle, clear: undefined }, []);
  assert.match(m.reply, /on shoulder\.L/);
});

test("the trooper set at rest crosses neither the female body nor the pieces under it", () => {
  const d = dressArmour(wearBody("female"), "trooper", {
    poses: [],
    fix: false,
  });
  const rest = d.totals.find((t) => t.pose === "rest");
  assert.ok(rest);
  assert.equal(rest.body, 0, d.reply);
  assert.equal(rest.layers, 0, d.reply);
});
