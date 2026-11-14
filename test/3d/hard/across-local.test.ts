// An across round larger than the outline's tightest corner: applied at the stated size where
// the outline allows, reduced only at the tight corner, and the reply names that corner by its
// place and by the outline's point numbers. A swelled grip with a 7 mm round builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();

// a grip from the side: a raked back, a short step at the top rear (the tight corner)
const GRIP: LoopSpec = {
  start: [0, 0],
  segments: [
    { to: [0.045, 0] },
    { to: [0.0465, -0.0025] },
    { to: [0.062, -0.1] },
    { to: [0.022, -0.11] },
    { to: [0.004, -0.06] },
  ],
  close: true,
} as LoopSpec;

const roundSizes = (lines: string[]) => lines.join("\n");

test("a round larger than the tight corner: stated size elsewhere, reduced there, named", () => {
  const p = buildProfile(cad, "g", {
    outline: GRIP,
    width: 0.032,
    across: { round: 0.007 },
  } as ProfileSpec);
  assert.ok(p.measure().closed);
  const lines = refLines(p);
  const txt = roundSizes(lines);
  // the reduced corner is named: side number, outline points and place in metres
  // the reduced edges sit at the tight step (side 1 or 2); the long back and front keep 7 mm
  assert.match(
    txt,
    /reduced at the tight corner\(s\) only: side_[12] \(outline points [01] to [12]\) at \(0\.0\d+, -?0(\.0\d+)?\) m 0\.00\d+ m/,
    txt,
  );
  assert.doesNotMatch(txt, /side_[345] \(/, txt);
  assert.match(txt, /0\.007 m on the other \d+ edge/, txt);
  // most round faces are the stated size: the round across the long back side is 7 mm
  const fm = p.faceMeasure("g:round_3_left");
  assert.ok(fm, "round on side 3");
  p.dispose();
});

test("a swelled grip with a 7 mm rounded front and back strap builds", () => {
  const p = buildProfile(cad, "g", {
    outline: GRIP,
    width: 0.03,
    across: { round: 0.007 },
    swell: [
      { at: 0.01, width: 0.029 },
      { at: 0.03, width: 0.033 },
      { at: 0.05, width: 0.026 },
    ],
  } as ProfileSpec);
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  const txt = refLines(p).join("\n");
  assert.doesNotMatch(txt, /used everywhere/, txt);
  p.dispose();
});
