// Morphs on a frozen mesh: made by sculpting between begin and end, or from the difference of
// two frozen meshes with the same hash; weights 0..1 and combinations; mirrored from a one-sided
// morph; kept through later base edits (offsets stored in each vertex's own frame); listed in
// every reply with their largest offset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import {
  applyFixed,
  fixedFromJSON,
  fixedToJSON,
  freezeMesh,
  morphOffsets,
  findMorph,
  posed,
  toRegionMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import type { FixedStatement } from "../../../src/core3d/soft/fixed/index.ts";
import { headMesh } from "./shapes.ts";

const head = headMesh();
const marks: FixedStatement[] = [
  { landmark: "chin", at: head.at.chin },
  { landmark: "crown", at: head.at.crown },
  { landmark: "nose_tip", at: head.at.nose_tip },
  { landmark: "left_mouth_corner", at: head.at.left_mouth_corner },
  {
    region: "jaw",
    plane: { point: [0, head.at.lower_lip[1] + 0.001, 0], normal: [0, -1, 0] },
    within: "head:face",
  },
];
const base = applyFixed(freezeMesh(head.mesh).fixed, marks).fixed;
const smile: FixedStatement[] = [
  { morph: "begin", name: "smile_left" },
  {
    sculpt: "move",
    where: { landmark: "left_mouth_corner" },
    radius: 0.025,
    by: [0.004, 0.006, -0.002],
    symmetric: false,
  },
  { morph: "end" },
];
const jaw: FixedStatement[] = [
  { morph: "begin", name: "jaw_open" },
  {
    sculpt: "move",
    where: { region: "jaw" },
    radius: 0.015,
    by: [0, -0.012, -0.004],
  },
  { morph: "end" },
];

test("begin / end: the morph holds the sculpt; the base is restored", () => {
  const sculpted = applyFixed(base, [smile[1]]).fixed.positions;
  const r = applyFixed(base, smile);
  const f = r.fixed;
  assert.deepEqual(Array.from(f.positions), Array.from(base.positions));
  const P = posed(f, { smile_left: 1 });
  let err = 0;
  for (let i = 0; i < P.length; i++)
    err = Math.max(err, Math.abs(P[i] - sculpted[i]));
  assert.ok(err < 1e-6, `posed differs from the sculpt by ${err} m`);
  assert.match(
    r.report.join("\n"),
    /morph smile_left: \d+ vertices, largest 7\.\d mm; base restored\./,
  );
  assert.match(
    r.report.at(-1) ?? "",
    /^morphs: smile_left \(\d+ vertices, largest 7\.\d mm at/,
  );
});

test("weights 0..1, combinations, and a weight out of range refused", () => {
  const f = applyFixed(base, [...smile, ...jaw]).fixed;
  const half = posed(f, { jaw_open: 0.5 });
  const full = posed(f, { jaw_open: 1 });
  const both = posed(f, { jaw_open: 1, smile_left: 1 });
  const s = posed(f, { smile_left: 1 });
  for (let i = 0; i < half.length; i++) {
    assert.ok(Math.abs(half[i] - (base.positions[i] + full[i]) / 2) < 1e-9);
    assert.ok(Math.abs(both[i] - (full[i] + s[i] - base.positions[i])) < 1e-9);
  }
  assert.ok(checkMesh(toRegionMesh(f, both)).ok);
  assert.throws(() => posed(f, { jaw_open: 1.5 }), /weights run from 0 to 1/);
  assert.throws(
    () => posed(f, { frown: 1 }),
    /no morph frown.*morphs: smile_left, jaw_open/,
  );
});

test("mirrored morph from a one-sided one", () => {
  const r = applyFixed(base, [
    ...smile,
    { morph: "mirror", from: "smile_left" },
  ]);
  const f = r.fixed;
  const L = morphOffsets(f, findMorph(f, "smile_left"));
  const R = morphOffsets(f, findMorph(f, "smile_right"));
  for (let v = 0; v < f.mirror.length; v++) {
    const u = f.mirror[v];
    if (u < 0) continue;
    assert.ok(Math.abs(R[u * 3] + L[v * 3]) < 1e-6);
    assert.ok(Math.abs(R[u * 3 + 1] - L[v * 3 + 1]) < 1e-6);
    assert.ok(Math.abs(R[u * 3 + 2] - L[v * 3 + 2]) < 1e-6);
  }
  assert.match(
    r.report.join("\n"),
    /morph smile_right: mirror of smile_left, \d+ vertices, largest 7\.\d mm\./,
  );
});

test("from the difference of two frozen meshes with the same hash", () => {
  const other = applyFixed(base, [jaw[1]]).fixed;
  const r = applyFixed(
    base,
    [{ morph: "difference", name: "jaw_open" }],
    other,
  );
  const P = posed(r.fixed, { jaw_open: 1 });
  for (let i = 0; i < P.length; i++)
    assert.ok(Math.abs(P[i] - other.positions[i]) < 1e-6);
  const stranger = freezeMesh(headMesh({ cols: 40 }).mesh).fixed;
  assert.throws(
    () => applyFixed(base, [{ morph: "difference", name: "x" }], stranger),
    /a morph needs the same vertices and faces/,
  );
});

test("a later base edit keeps the morphs: untouched places exactly, moved places carried along", () => {
  const f = applyFixed(base, [...smile, ...jaw]).fixed;
  // an edit away from the mouth: the morph offsets near the mouth are unchanged
  const g = applyFixed(f, [
    {
      sculpt: "inflate",
      where: { landmark: "crown" },
      radius: 0.03,
      amount: 0.004,
    },
  ]).fixed;
  const a = morphOffsets(f, findMorph(f, "smile_left"));
  const b = morphOffsets(g, findMorph(g, "smile_left"));
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9);
  // the head lengthened 10 % by a handle: the jaw opens further in proportion, still valid
  const h = applyFixed(f, [
    { handle: "length", from: "chin", to: "crown", metres: 0.242 },
  ]);
  const before = findMorph(f, "jaw_open");
  const after = morphOffsets(h.fixed, findMorph(h.fixed, "jaw_open"));
  let largest = 0;
  for (let v = 0; v < after.length / 3; v++)
    largest = Math.max(
      largest,
      Math.hypot(after[v * 3], after[v * 3 + 1], after[v * 3 + 2]),
    );
  assert.ok(
    largest > before.largest && largest < before.largest * 1.15,
    `${before.largest} -> ${largest}`,
  );
  assert.ok(
    checkMesh(
      toRegionMesh(h.fixed, posed(h.fixed, { jaw_open: 1, smile_left: 1 })),
    ).ok,
  );
  assert.match(h.report.at(-1) ?? "", /^morphs: smile_left .*; jaw_open /);
});

test("morph statements refuse what does not fit, and the saved form keeps morphs", () => {
  assert.throws(
    () => applyFixed(base, [{ morph: "end" }]),
    /no morph is being made/,
  );
  assert.throws(
    () =>
      applyFixed(base, [
        { morph: "begin", name: "a" },
        { morph: "begin", name: "b" },
      ]),
    /morph a is still being made/,
  );
  const r = applyFixed(base, [{ morph: "begin", name: "a" }]);
  assert.match(r.report[0], /morph a is being made/);
  const f = applyFixed(base, smile).fixed;
  const g = fixedFromJSON(JSON.parse(JSON.stringify(fixedToJSON(f))));
  const P = posed(g, { smile_left: 1 });
  const Q = posed(f, { smile_left: 1 });
  for (let i = 0; i < P.length; i++) assert.ok(Math.abs(P[i] - Q[i]) < 1e-9);
});
