// An inward offset of a slot keeps its shape: a 20 x 4 mm slot (straight sides, round ends),
// drawn exactly and drawn the way a trace gives it (short sides, near-tangent joints, ends of
// three arcs), shrinks by twice the offset both ways and never grows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { robustLoop } from "../../../src/core3d/kernel/exact/loop-clean.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const size = (l: LoopSpec): [number, number] => {
  const pts = [
    l.start,
    ...l.segments.flatMap((s) => [
      s.to,
      ...("through" in s ? [s.through] : []),
    ]),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
};

test("a drawn slot offset by -0.8 mm is 18.4 x 2.4 mm", () => {
  const slot: LoopSpec = {
    start: [-0.008, -0.002],
    segments: [
      { to: [0.008, -0.002] },
      { to: [0.008, 0.002], through: [0.01, 0] },
      { to: [-0.008, 0.002] },
      { to: [-0.008, -0.002], through: [-0.01, 0] },
    ],
  } as LoopSpec;
  const [w, h] = size(robustLoop(slot, { offset: -0.0008 }).loop);
  assert.ok(Math.abs(w - 0.0184) < 1e-6, `width ${w}`);
  assert.ok(Math.abs(h - 0.0024) < 1e-6, `height ${h}`);
});

test("a traced slot (ends of three arcs, slightly bent sides) shrinks evenly", () => {
  // the round ends as three arcs each and the long sides in two pieces each, as a trace gives them
  const r = 0.002;
  const end = (cx: number, s: 1 | -1) => {
    const p = (a: number): [number, number] => [
      cx + s * r * Math.cos(a),
      s * r * Math.sin(a),
    ];
    return [
      { to: p(-Math.PI / 6), through: p(-Math.PI / 3) },
      { to: p(Math.PI / 6), through: p(0) },
      { to: p(Math.PI / 2), through: p(Math.PI / 3) },
    ];
  };
  const slot = {
    start: [-0.008, -0.002],
    segments: [
      { to: [0.00001, -0.00201] },
      { to: [0.008, -0.002] },
      ...end(0.008, 1),
      { to: [0.00001, 0.00201] },
      { to: [-0.008, 0.002] },
      ...end(-0.008, -1),
    ],
  } as unknown as LoopSpec;
  const before = size(slot);
  const after = size(robustLoop(slot, { offset: -0.0008 }).loop);
  assert.ok(
    Math.abs(before[0] - after[0] - 0.0016) < 5e-5,
    `width ${before[0]} -> ${after[0]}`,
  );
  assert.ok(
    Math.abs(before[1] - after[1] - 0.0016) < 5e-5,
    `height ${before[1]} -> ${after[1]}`,
  );
});
