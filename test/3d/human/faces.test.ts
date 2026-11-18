// Faces that differ: the seeded person generator gives different people inside human ranges,
// the same seed gives the same person, and the two bases differ the way men and women do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import {
  withHumanMorphs,
  generatePerson,
  FACE_MORPHS,
} from "../../../src/core3d/human/morphs.ts";
import {
  landmarkAt,
  posed,
  regionVertices,
} from "../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../src/core3d/soft/fixed/mesh.ts";

const morphed = {
  female: withHumanMorphs(loadBase("female")).fixed,
  male: withHumanMorphs(loadBase("male")).fixed,
};

/** Face measures in metres: eye gap, eye line to chin, nose projection, nose to chin, jaw width, brow ridge, neck width. */
function measures(f: FixedMesh, P: Float64Array) {
  const L = (n: string) => landmarkAt(f, n, P);
  const le = L("left_eye"),
    re = L("right_eye"),
    nose = L("nose_tip"),
    chin = L("chin");
  const maxX = (region: string, y0 = -Infinity, y1 = Infinity) => {
    let m = 0;
    for (const v of regionVertices(f, region))
      if (P[v * 3 + 1] > y0 && P[v * 3 + 1] < y1)
        m = Math.max(m, Math.abs(P[v * 3]));
    return m;
  };
  let brow = -Infinity;
  for (const v of regionVertices(f, "left_brow"))
    brow = Math.max(brow, P[v * 3 + 2]);
  return {
    eyeGap: Math.abs(le[0] - re[0]),
    eyeToChin: (le[1] + re[1]) / 2 - chin[1],
    noseOut: nose[2] - (le[2] + re[2]) / 2,
    noseToChin: nose[1] - chin[1],
    jawWidth: 2 * maxX("jaw", chin[1], nose[1]),
    browOut: brow - (le[2] + re[2]) / 2,
    neckWidth:
      2 * maxX("neck", L("neck_front")[1] - 0.012, L("neck_front")[1] + 0.012),
  };
}

/** Human ranges for adults (metres), loose: from small women to large men. */
const RANGES: Record<string, [number, number]> = {
  eyeGap: [0.052, 0.078],
  eyeToChin: [0.07, 0.12],
  noseOut: [0.01, 0.045],
  noseToChin: [0.045, 0.09],
  jawWidth: [0.085, 0.165],
  browOut: [-0.01, 0.02],
  neckWidth: [0.08, 0.15],
};

test("the same seed gives the same person; every face morph exists", () => {
  assert.deepEqual(generatePerson("male", 7), generatePerson("male", 7));
  for (const sex of ["female", "male"] as const)
    for (const n of FACE_MORPHS)
      assert.ok(
        morphed[sex].morphs.some((m) => m.name === n),
        `${sex} morph ${n}`,
      );
});

test("eight seeds per sex: different people inside human ranges", () => {
  for (const sex of ["female", "male"] as const) {
    const f = morphed[sex];
    const ms = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => {
      const p = generatePerson(sex, s);
      for (const w of Object.values(p.weights)) assert.ok(w >= 0 && w <= 1);
      return measures(f, posed(f, p.weights) as Float64Array);
    });
    for (const m of ms)
      for (const [k, [lo, hi]] of Object.entries(RANGES)) {
        const v = m[k as keyof typeof m];
        assert.ok(
          v >= lo && v <= hi,
          `${sex} ${k} ${(v * 1000).toFixed(1)} mm outside ${lo * 1000}..${hi * 1000}`,
        );
      }
    // every two people differ by at least 2 mm in some measure, and by 4 mm on average in their largest
    let sum = 0,
      pairs = 0;
    for (let i = 0; i < ms.length; i++)
      for (let j = i + 1; j < ms.length; j++) {
        const d = Math.max(
          ...Object.keys(RANGES).map((k) =>
            Math.abs(
              ms[i][k as keyof (typeof ms)[0]] -
                ms[j][k as keyof (typeof ms)[0]],
            ),
          ),
        );
        assert.ok(
          d >= 0.002,
          `${sex} seeds ${i + 1} and ${j + 1} differ by only ${(d * 1000).toFixed(1)} mm`,
        );
        sum += d;
        pairs++;
      }
    assert.ok(
      sum / pairs >= 0.004,
      `${sex} mean largest difference ${((sum / pairs) * 1000).toFixed(1)} mm`,
    );
  }
});

test("the bases differ by sex: the male has the heavier brow, wider jaw, longer face and thicker neck", () => {
  const f = loadBase("female"),
    m = loadBase("male");
  const a = measures(f, f.positions),
    b = measures(m, m.positions);
  // relative to the eye gap, so the male's larger size alone does not pass it
  const rel = (
    x: ReturnType<typeof measures>,
    k: keyof ReturnType<typeof measures>,
  ) => x[k] / x.eyeGap;
  assert.ok(
    rel(b, "jawWidth") > rel(a, "jawWidth") + 0.03,
    `jaw ${rel(a, "jawWidth").toFixed(3)} / ${rel(b, "jawWidth").toFixed(3)}`,
  );
  assert.ok(
    rel(b, "eyeToChin") > rel(a, "eyeToChin") + 0.03,
    `face ${rel(a, "eyeToChin").toFixed(3)} / ${rel(b, "eyeToChin").toFixed(3)}`,
  );
  assert.ok(
    rel(b, "neckWidth") > rel(a, "neckWidth") + 0.05,
    `neck ${rel(a, "neckWidth").toFixed(3)} / ${rel(b, "neckWidth").toFixed(3)}`,
  );
  assert.ok(b.browOut > a.browOut + 0.001, `brow ${a.browOut} / ${b.browOut}`);
});
