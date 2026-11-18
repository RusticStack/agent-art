// Hair as a mass (drapes) and calm edges: a drape is one closed sheet with volume whose columns
// follow guide curves and part into a stated number of broad clumps toward the end; the edge
// metric finds saw teeth (sharp tips shorter than TIP_MIN and corners of the contact line) and
// the plane size; long hair has no gap over the back of the head; a beard leaves the mouth clear.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import {
  buildHair,
  scalpFrame,
  scalpGround,
  drapePiece,
  drapeLengths,
  drapeColumns,
  TIP_MIN,
  HAIR_STYLES,
  BEARDS,
  type DrapePart,
  type HairStatement,
} from "../../../src/core3d/human/hair/index.ts";
import { rayTri, type V3 } from "../../../src/core3d/human/hair/vec.ts";

const female = loadBase("female");
const male = loadBase("male");

test("a drape: columns on every clump middle and border, borders shorter, guides out of the body", () => {
  assert.equal(drapeColumns(5, 3), 7);
  assert.equal(drapeColumns(4, 0), 4);
  const L = drapeLengths(7, 3, 0.3);
  assert.deepEqual(
    [L[0], L[1], L[2]].map((x) => Math.round(x * 100) / 100),
    [0.7, 1, 0.7],
  );
  const fr = scalpFrame(female);
  const g = scalpGround(fr, () => 0.01);
  const d: DrapePart = {
    part: "drape",
    root: [
      [95, 0.3],
      [180, 0.26],
      [265, 0.3],
    ],
    flow: "out",
    length: 0.3,
    thick: 0.016,
    ends: 3,
  };
  const r = drapePiece(
    g,
    d,
    (a) => [a[0], a[1] as number],
    () => 0.01,
    0.04,
    1,
  );
  assert.equal(r.tips.length, 3, "one tip per clump");
  for (const gd of r.guides)
    for (const p of gd.pts)
      assert.ok(fr.closest(p).d > -1e-6, "outside the body");
  // the clump middles reach further down than the borders
  const endY = r.guides.map((gd) => gd.pts[gd.pts.length - 1][1]);
  assert.ok(endY[1] < endY[0] - 0.02 && endY[1] < endY[2] - 0.02, `${endY}`);
  assert.throws(
    () =>
      drapePiece(
        g,
        { ...d, root: [[0, 0.5]] },
        (a) => [a[0], a[1] as number],
        () => 0,
        0.04,
        1,
      ),
    /two or more points/,
  );
});

test("the edge metric finds saw teeth: a cap with wedge tips has them, a rounded feathered cap at most one", async () => {
  const lib = await loadMesh();
  const teeth: HairStatement = {
    name: "teeth",
    parts: [
      {
        part: "cap",
        top: 0.012,
        feather: 0.12,
        tips: [{ u: [0, 60], count: 5, length: 0.008 }],
      },
    ],
  };
  const a = await buildHair(teeth, male, { lib });
  assert.ok(a.facts.spikes >= 3, a.reply.split("\n")[2]);
  const calm = await buildHair(
    { name: "calm", parts: [{ part: "cap", top: 0.012, feather: 0.3 }] },
    male,
    { lib },
  );
  // one corner is left where the edge meets the ear on the male base (see the note)
  assert.ok(calm.facts.spikes <= 1, calm.reply.split("\n")[2]);
  assert.match(calm.reply, /spike\(s\)/);
});

test("the restyled masses: closed, in budget, clump tips within the stated count, larger planes", async () => {
  const lib = await loadMesh();
  for (const f of [female, male])
    for (const st of [
      HAIR_STYLES.shoulder_loose,
      HAIR_STYLES.swept_back,
      BEARDS.full_beard,
    ]) {
      const h = await buildHair(st, f, { lib });
      const line = h.reply.split("\n").slice(0, 3).join(" | ");
      assert.ok(h.facts.closed && h.facts.inBudget, line);
      if (st.tips !== undefined) assert.ok(h.facts.tips <= st.tips, line);
      for (const t of h.tips) assert.ok(t.length >= TIP_MIN, line);
      // the P7.9 versions measured 13 to 27 mm (head hair) and 7.6 mm (beard)
      assert.ok(h.facts.plane_mm >= (h.kind === "beard" ? 12 : 18), line);
      assert.ok(
        h.parts.some(
          (p) =>
            p.kind === "drape" || p.kind === "beard_drape" || p.kind === "loft",
        ),
      );
    }
});

const hitsHair = (P: Float64Array, T: Uint32Array, o: V3, d: V3) => {
  for (let t = 0; t < T.length; t += 3) {
    const v = (i: number): V3 => [
      P[T[i] * 3],
      P[T[i] * 3 + 1],
      P[T[i] * 3 + 2],
    ];
    const s = rayTri(o, d, v(t), v(t + 1), v(t + 2));
    if (s > 0 && s < 0.5) return true;
  }
  return false;
};

test("long hair is a mass: no gap over the back of the head; a full beard leaves the mouth clear", async () => {
  const lib = await loadMesh();
  for (const f of [female, male]) {
    const h = await buildHair(HAIR_STYLES.shoulder_loose, f, { lib });
    const fr = h.frame;
    const nape = fr.points.find((p) => p.name === "nape")!.at;
    const top = fr.point(180, 0.2).at;
    let miss = 0;
    for (let k = 0; k <= 6; k++)
      for (const x of [-0.04, -0.02, 0, 0.02, 0.04]) {
        const y = nape[1] + ((top[1] - nape[1]) * k) / 6;
        if (!hitsHair(h.positions, h.triangles, [x, y, -0.4], [0, 0, 1]))
          miss++;
      }
    assert.equal(miss, 0, `${miss} rays from behind find no hair`);
    const b = await buildHair(BEARDS.full_beard, f, { lib });
    const m = fr.marks.mouth;
    assert.ok(
      !hitsHair(b.positions, b.triangles, [m[0], m[1], m[2] + 0.2], [0, 0, -1]),
      "the mouth is clear",
    );
  }
});
