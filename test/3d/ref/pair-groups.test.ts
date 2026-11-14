// A second picture that shows another version of the asset: the front bodies stand elsewhere
// there. The pairs are ranked by residual and grouped by body, and the reply says that those
// bodies disagree with every camera that fits the rest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { groupPairs } from "../../../src/core3d/ref/pairgroups.ts";
import type { BodyPair } from "../../../src/core3d/ref/second-view.ts";
import type { V3 } from "../../../src/core3d/ref/perspective.ts";
import { BODIES, CAMERAS, H0, W0, reader } from "./perspective-scene.ts";

function pairsOf(
  shift: V3,
  moved: string[],
  count: Record<string, number>,
): BodyPair[] {
  const B = CAMERAS.low_rear!;
  const rd = reader(B, 21);
  const out: BodyPair[] = [];
  for (const b of BODIES) {
    const n = count[b.name] ?? 0;
    const corners: V3[] = [
      [b.hw, b.y[0], b.z[0]],
      [b.hw, b.y[1], b.z[1]],
      [-b.hw, b.y[0], b.z[1]],
      [b.hw, b.y[1], b.z[0]],
    ];
    corners.slice(0, n).forEach((X, k) => {
      const shown: V3 = moved.includes(b.name)
        ? [X[0] + shift[0], X[1] + shift[1], X[2] + shift[2]]
        : X;
      out.push({
        name: `${b.name}_${k}`,
        model: X,
        picture: rd(shown),
        body: b.name,
      });
    });
  }
  return out;
}

const COUNT = {
  receiver: 3,
  stock: 3,
  butt: 3,
  grip: 2,
  magazine: 2,
  foregrip: 3,
  muzzle: 3,
};

test("the front bodies of another version disagree with every camera that fits the rear, and are named", () => {
  const pairs = pairsOf([0, 0.04, 0.07], ["foregrip", "muzzle"], COUNT);
  const g = groupPairs(pairs, W0, H0, { fov: [20, 70] });
  assert.deepEqual(
    [...g.apart].sort(),
    ["foregrip", "muzzle"],
    g.lines.join("\n"),
  );
  assert.match(
    g.lines.at(-1)!,
    /"foregrip" and "muzzle" disagree with every camera that fits the rest/,
  );
  assert.match(g.lines.at(-1)!, /another version of the asset/);
  // ranked: the moved bodies' pairs come first
  assert.ok(
    g.ranked.slice(0, 6).every((r) => ["foregrip", "muzzle"].includes(r.body)),
  );
});

test("pairs that all fit: no body is named", () => {
  const g = groupPairs(pairsOf([0, 0, 0], [], COUNT), W0, H0, {
    fov: [20, 70],
  });
  assert.deepEqual(g.apart, []);
});
