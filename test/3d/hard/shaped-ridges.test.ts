// Ridges that wrap round a stretch of a profile's outline: bars standing out of the arced front
// of a foregrip, round onto both flat sides, of lengths blended from first to last, with round
// tips; on a pillowed body and on a rounded flat one; one closed solid; refusals say what fits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";

const cad = await loadCad();

const FORE = {
  start: [0, 0],
  segments: [
    { to: [0.05, 0], name: "top" },
    { to: [0.05, -0.08], name: "back" },
    { to: [0.014, -0.08], name: "low" },
    { to: [0, 0], through: [-0.006, -0.042], name: "front" },
  ],
};
const make = (across: unknown, ridges: unknown) =>
  buildProfile(cad, "fg", {
    outline: FORE,
    plane: "left",
    width: 0.024,
    across,
    ridges,
  } as unknown as ProfileSpec);
const RIDGES = {
  side: "front",
  count: 9,
  width: 0.0045,
  height: 0.0028,
  length: [0.012, 0.007],
};

for (const [name, across] of [
  ["pillowed", { pillow: { edge: 0.014, reach: 0.007 } }],
  ["rounded", { round: 0.003 }],
] as const)
  test(`ridges on a ${name} foregrip: 9 wrap the arced front onto both sides`, () => {
    const plain = buildProfile(cad, "fg", {
      outline: FORE,
      plane: "left",
      width: 0.024,
      across,
    } as unknown as ProfileSpec);
    const p0 = plain.measure();
    plain.dispose();
    const p = make(across, RIDGES);
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1, "one closed solid");
    assert.ok(cad.isValid(p.shape));
    // out from both flat sides (x) and out of the front (+z: the front is u = 0, world z 0)
    assert.ok(
      m.bounds.size[0]! - p0.bounds.size[0]! > 2 * 0.0028 - 2e-4,
      `across ${m.bounds.size[0]}`,
    );
    assert.ok(
      m.bounds.max[2]! - p0.bounds.max[2]! > 0.002,
      `front ${m.bounds.max[2]}`,
    );
    assert.ok(m.volume > p0.volume);
    const line = refLines(p).find((l) => l.startsWith("ridges:")) ?? "";
    assert.match(
      line,
      /^ridges: 9 of 9 ridge\(s\) 0\.0045 m wide, 0\.0028 m high, .* along [\d.]+ m of side front, 0\.007 to 0\.012 m into the sides with round tips; \d+ ridge faces/,
    );
    const names = new Set(p.faces({}).items.map((f) => f.base));
    assert.ok(names.has("fg:ridge_top") && names.has("fg:ridge_side"));
    p.dispose();
  });

test("ridges: refusals name the sides and the count that fits", () => {
  assert.throws(
    () => make({ round: 0.003 }, { ...RIDGES, side: "nose" }),
    /no outline side is named "nose".*front/s,
  );
  assert.throws(
    () => make({ round: 0.003 }, { ...RIDGES, count: 30 }),
    /30 ridges 0\.0045 m wide do not fit .*give count at most \d+/s,
  );
  assert.throws(
    () => make({ round: 0.003 }, { ...RIDGES, length: [0.01, 0.01, 0.01] }),
    /3 values for 9 ridges/,
  );
});
