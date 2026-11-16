// Our own morphs on both bases: every stated morph is made, pairs mirror, two people per base.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import {
  PEOPLE,
  personPositions,
  withHumanMorphs,
} from "../../../src/core3d/human/morphs.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/index.ts";

const NAMES = [
  "build_heavy",
  "build_lean",
  "legs_long",
  "arms_long",
  "shoulders_wide",
  "hips_wide",
  "chest_full",
  "nose_long",
  "nose_wide",
  "jaw_wide",
  "chin_forward",
  "cheeks_full",
  "blink_left",
  "blink_right",
  "brow_down",
  "frown",
  "lips_press",
  "squint_left",
  "squint_right",
  "viseme_oo",
  "viseme_ee",
];

for (const sex of ["female", "male"] as const) {
  test(`${sex}: every morph is made with its largest offset; the base's own are kept`, () => {
    const r = withHumanMorphs(loadBase(sex));
    const names = r.fixed.morphs.map((m) => m.name);
    assert.deepEqual(names.slice(0, 3), ["jaw_open", "brow_up", "smile"]);
    for (const n of NAMES) assert.ok(names.includes(n), n);
    for (const m of r.fixed.morphs)
      assert.ok(
        m.largest > 0.001 && m.largest < 0.06,
        `${m.name} ${m.largest}`,
      );
    assert.match(
      r.lines.join("\n"),
      /legs_long: \d+ vertices, largest 5\d\.\d mm/,
    );
    // pairs mirror: blink_right moves the right eye as blink_left moves the left
    const f = r.fixed;
    const dl =
      landmarkAt(f, "left_eye", personPositions(f, { blink_left: 1 }))[1] -
      landmarkAt(f, "left_eye")[1];
    const dr =
      landmarkAt(f, "right_eye", personPositions(f, { blink_right: 1 }))[1] -
      landmarkAt(f, "right_eye")[1];
    assert.ok(Math.abs(dl - dr) < 1e-6 && dl < 0, `${dl} ${dr}`);
    assert.equal(
      landmarkAt(f, "right_eye", personPositions(f, { blink_left: 1 }))[1],
      landmarkAt(f, "right_eye")[1],
    );
    // the UVs ride along
    assert.equal(f.carried.uv?.length, (f.triangles.length / 3) * 6);
  });

  test(`${sex}: two people differ from the base and from each other`, () => {
    const f = withHumanMorphs(loadBase(sex)).fixed;
    const people = Object.values(PEOPLE[sex]).map((w) => personPositions(f, w));
    assert.equal(people.length, 2);
    const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => {
      let d = 0;
      for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
      return d;
    };
    assert.ok(
      gap(people[0], f.positions) > 0.01 &&
        gap(people[1], f.positions) > 0.01 &&
        gap(people[0], people[1]) > 0.01,
    );
  });
}
