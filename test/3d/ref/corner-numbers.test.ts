// Corners picked by number: proposals keep their numbers from one crop to a closer one, the turns of
// a mask border are proposed within 3 px of the true corners, and a shape is stated by numbers mixed
// with typed points.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Raster } from "../../../src/core3d/backends/picture.ts";
import { suggest } from "../../../src/core3d/ref/suggest.ts";
import {
  addTurns,
  keepNumbers,
  outlineTurns,
  pointsByNumber,
} from "../../../src/core3d/ref/cornerids.ts";
import type { Px } from "../../../src/core3d/ref/symmetry.ts";

const W = 400;
const H = 300;
// a six-sided part, picture pixels
const POLY: Px[] = [
  [80, 150],
  [140, 70],
  [270, 60],
  [330, 140],
  [280, 230],
  [120, 235],
];

const inside = (x: number, y: number) => {
  let c = false;
  for (let i = 0, j = POLY.length - 1; i < POLY.length; j = i++) {
    const [xi, yi] = POLY[i];
    const [xj, yj] = POLY[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      c = !c;
  }
  return c;
};

function raster(): Raster {
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // 4 x 4 samples per pixel, so the border is anti-aliased like a render
      let s = 0;
      for (let dy = 0; dy < 4; dy++)
        for (let dx = 0; dx < 4; dx++)
          s += inside(x + (dx + 0.5) / 4, y + (dy + 0.5) / 4) ? 1 : 0;
      const v = 30 + (190 * s) / 16;
      data.set([v, v, v], (y * W + x) * 3);
    }
  return { width: W, height: H, channels: 3, data } as Raster;
}

/** The mask border as pixel stairs (cell corners along the inside cells' edges, in order). */
function maskStairs(): Px[] {
  const out: Px[] = [];
  for (let i = 0; i < POLY.length; i++) {
    const a = POLY[i];
    const b = POLY[(i + 1) % POLY.length];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let k = 0; k < n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n;
      const y = a[1] + ((b[1] - a[1]) * k) / n;
      out.push([Math.round(x), Math.round(y)]);
    }
  }
  return out;
}

test("numbers kept from a crop to a closer one; mask turns proposed at the corners", () => {
  const r = raster();
  const first = suggest(r, [0, 0, W, H]);
  const a = keepNumbers(undefined, first);
  assert.ok(first.corners.length >= 6, `${first.corners.length} corners`);
  const near = (p: Px, list: { n: number; at: Px }[]) =>
    list.find((c) => Math.hypot(c.at[0] - p[0], c.at[1] - p[1]) <= 3);
  const numOf = POLY.map((p) => near(p, first.corners)?.n);
  assert.ok(
    numOf.filter((n) => n !== undefined).length >= 5,
    JSON.stringify(numOf),
  );
  // a closer crop round the right half: the corners there keep their numbers
  const second = suggest(r, [200, 30, 180, 240]);
  const b = keepNumbers(a.store, second);
  assert.ok(b.kept >= 2, `kept ${b.kept}`);
  for (const i of [2, 3, 4]) {
    const c = near(POLY[i], second.corners);
    if (c && numOf[i] !== undefined) assert.equal(c.n, numOf[i], `corner ${i}`);
  }
  // mask border turns: every corner of the part within 3 px
  const turns = outlineTurns(maskStairs());
  const hit = POLY.filter((p) =>
    turns.some((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) <= 3),
  );
  assert.equal(hit.length, 6, JSON.stringify(turns));
  const added = addTurns(second, turns);
  assert.ok(added >= 0);
  // a shape by numbers and one typed point
  const n2 = numOf[2] ?? b.store.corners[0].n;
  const sh = pointsByNumber([n2, [300, 200], n2], b.store);
  assert.equal(sh.numbered, 2);
  assert.deepEqual(sh.points[1], [300, 200]);
  assert.throws(
    () => pointsByNumber([9999], b.store),
    /no proposed corner 9999/,
  );
});
