// A body placed by one outline in one view: the generated craft's pod, moved off, is put back to
// where the front view's outline has it (height and width only, along unchanged); a mirrored body
// on the other side is measured with its copy on the outline's side.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { placeByView } from "../../../src/core3d/soft/craft.ts";
import { craftReferences, TRUTH2 } from "./viewcraft.ts";
import type { SoftBody } from "../../../src/core3d/soft/types.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "place-")), {
  origin: true,
  v3: true,
});

const pod = (): SoftBody =>
  buildFromViews(
    "pod",
    {
      plan: "top_pod",
      profile: "left_pod",
      centre: "own",
      section: { front: "front_pod", rear: "back_pod" },
    },
    { refs: set.refs },
  );

const middle = (b: SoftBody) => {
  const P = b.mesh.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P[i + k]);
      hi[k] = Math.max(hi[k], P[i + k]);
    }
  return [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
};

const move = (b: SoftBody, d: number[], flipX = false) => {
  const P = b.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    if (flipX) P[i] = -P[i];
    for (let k = 0; k < 3; k++) P[i + k] += d[k];
  }
};

test("the pod to its outline in the front view: height and width move back, length stays", () => {
  const b = pod();
  const before = middle(b);
  move(b, [-0.12, 0.25, 0.4]);
  const words = placeByView(
    set.refs,
    b,
    { name: "pod", place: { outline: "front_pod" } },
    undefined,
  );
  const after = middle(b);
  assert.ok(
    Math.abs(after[0] - before[0]) < 0.02,
    `x ${after[0]} vs ${before[0]}`,
  );
  assert.ok(
    Math.abs(after[1] - before[1]) < 0.02,
    `y ${after[1]} vs ${before[1]}`,
  );
  assert.ok(Math.abs(after[2] - (before[2] + 0.4)) < 1e-9, "z must not move");
  assert.match(
    words,
    /placed by front_pod in the front view: moved x \+0\.1\d*, y -0\.2/,
  );
  assert.ok(Math.abs(after[1] - TRUTH2.pod.y) < 0.05);
});

test("a mirrored body on the other side is placed by its copy on the outline's side", () => {
  const b = pod();
  const before = middle(b);
  move(b, [0, -0.2, 0], true); // the copy on -x, 0.2 m low
  placeByView(
    set.refs,
    b,
    { name: "pod", mirror: true, place: { outline: "front_pod" } },
    undefined,
  );
  const after = middle(b);
  assert.ok(Math.abs(after[0] + before[0]) < 0.02, `x ${after[0]}`);
  assert.ok(Math.abs(after[1] - before[1]) < 0.02, `y ${after[1]}`);
});
