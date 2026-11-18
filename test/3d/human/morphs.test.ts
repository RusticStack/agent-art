// Our own morphs on both bases: every stated morph is made, pairs mirror, two people per base.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import {
  PEOPLE,
  personPositions,
  withHumanMorphs,
} from "../../../src/core3d/human/morphs.ts";
import {
  landmarkAt,
  regionVertices,
} from "../../../src/core3d/soft/fixed/index.ts";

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
  "cheeks_raise",
];

for (const sex of ["female", "male"] as const) {
  test(`${sex}: every morph is made with its largest offset; the base's own are kept`, () => {
    const r = withHumanMorphs(loadBase(sex));
    const names = r.fixed.morphs.map((m) => m.name);
    assert.deepEqual(names.slice(0, 3), ["jaw_open", "brow_up", "smile"]);
    for (const n of NAMES) assert.ok(names.includes(n), n);
    for (const m of r.fixed.morphs)
      assert.ok(
        m.largest > 0.0015 && m.largest < 0.1,
        `${m.name} ${m.largest}`,
      );
    assert.match(
      r.lines.join("\n"),
      /legs_long: \d+ vertices, largest 9\d\.\d mm/,
    );
    // pairs mirror: blink_right moves the right lid as blink_left moves the left. P7.10: the eye
    // landmark is the ball's front (the ball does not blink), so the lids are read: the eye
    // region's largest downward move
    const f = r.fixed;
    const down = (side: string, w: Record<string, number>) => {
      const P = personPositions(f, w);
      let d = 0;
      for (const v of regionVertices(f, `${side}_eye`))
        d = Math.max(d, f.positions[v * 3 + 1] - P[v * 3 + 1]);
      return d;
    };
    const dl = down("left", { blink_left: 1 }),
      dr = down("right", { blink_right: 1 });
    assert.ok(Math.abs(dl - dr) < 1e-6 && dl > 0.004, `${dl} ${dr}`);
    assert.equal(down("right", { blink_left: 1 }), 0);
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
    // in shape at a glance: the silhouettes differ in height and in width at the waist
    const navelY = landmarkAt(f, "navel")[1];
    const torso = new Set(f.regions.find((r) => r.name === "torso")!.vertices);
    const shape = (P: ArrayLike<number>) => {
      let lo = Infinity,
        hi = -Infinity,
        w = 0;
      for (let i = 0; i < P.length; i += 3) {
        lo = Math.min(lo, P[i + 1]);
        hi = Math.max(hi, P[i + 1]);
        if (torso.has(i / 3) && Math.abs(P[i + 1] - navelY) < 0.03)
          w = Math.max(w, Math.abs(P[i]));
      }
      return { h: hi - lo, w };
    };
    const [a, b] = people.map(shape);
    assert.ok(
      Math.abs(a.h - b.h) > 0.04 || Math.abs(a.w - b.w) > 0.03,
      `${JSON.stringify(a)} ${JSON.stringify(b)}`,
    );
    assert.ok(Math.abs(a.w - b.w) > 0.02, `waist ${a.w} ${b.w}`);
  });
}
