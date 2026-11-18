// Hair as clumps along guide curves (flow) and feathered edges: the guide falls under gravity and
// never enters the body, the section has ridges that run root to tip, tips part at different
// lengths, clumps unite into one closed mass; the hairline thins to nothing with wedge tips and
// is blended with scalp paint; the parting is a valley; beards grow out of painted skin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../src/core3d/human/skin.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import { withHumanMorphs } from "../../../src/core3d/human/morphs.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import {
  HAIR_MOTIONS,
  hairMotionCheck,
  buildHair,
  capThickness,
  scalpFrame,
  scalpGround,
  clumpPieces,
  ridgeSection,
  paintScalp,
  paintBeard,
  HAIR_STYLES,
  BEARDS,
  type ClumpPart,
} from "../../../src/core3d/human/hair/index.ts";

const female = loadBase("female");
const male = loadBase("male");

test("a clump's guide curve falls under gravity, slides over the head and never enters the body", () => {
  const fr = scalpFrame(female);
  const g = scalpGround(fr, () => 0.008);
  const c: ClumpPart = {
    part: "clump",
    at: [60, 0.4],
    flow: "out",
    length: 0.26,
    width: 0.06,
    thick: 0.015,
    gravity: 0.6,
  };
  const { guide } = clumpPieces(g, c, 1, 0);
  const pts = guide.pts;
  for (const p of pts)
    assert.ok(fr.closest(p).d > -1e-6, `point ${p} is inside the body`);
  assert.ok(pts[pts.length - 1][1] < pts[0][1] - 0.12, "it hangs down");
  // no gravity and clinging: it stays on the head
  const flat = clumpPieces(
    g,
    { ...c, gravity: 0, cling: true, length: 0.12, flow: "back" },
    1,
    0,
  ).guide.pts;
  for (const p of flat) assert.ok(fr.closest(p).d < 0.03);
});

test("the section has ridges across; strips run root to tip; tips part at different lengths", () => {
  assert.equal(ridgeSection(2, 0.4).filter(([, y]) => y > 0).length, 3);
  assert.equal(ridgeSection(1, 0.4).filter(([, y]) => y > 0).length, 1);
  const fr = scalpFrame(male);
  const g = scalpGround(fr, () => 0.008);
  const c: ClumpPart = {
    part: "clump",
    at: [120, 0.5],
    flow: "out",
    length: 0.24,
    width: 0.07,
    thick: 0.015,
    tips: 3,
  };
  const { pieces } = clumpPieces(g, c, 3, 0);
  assert.equal(pieces.length, 4, "the body and three tips");
  // every strip id of the main tube spans the root and the split (planes along the flow)
  const main = pieces[0];
  const span = new Map<number, [number, number]>();
  main.strip.forEach((s, t) => {
    const a = main.along[t];
    const r = span.get(s) ?? [9, -9];
    span.set(s, [Math.min(r[0], a), Math.max(r[1], a)]);
  });
  for (const [, [lo, hi]] of span) assert.ok(hi - lo > 0.3);
  // the tips end at different heights
  const ends = pieces.slice(1).map((p) => {
    let y = 9;
    for (let i = 1; i < p.positions.length; i += 3)
      y = Math.min(y, p.positions[i]);
    return y;
  });
  assert.ok(Math.max(...ends) - Math.min(...ends) > 0.005, `tip ends ${ends}`);
});

test("clumps and drapes unite into one closed mass in the stated budget, on both bases, outside the body", async () => {
  const lib = await loadMesh();
  for (const f of [female, male])
    // (shoulder_loose is clumps on chains now: separate pieces, hair-chains.test.ts)
    for (const st of [HAIR_STYLES.long_straight, HAIR_STYLES.swept_back]) {
      const h = await buildHair(st, f, { lib });
      assert.ok(h.facts.closed && h.facts.inBudget, h.reply.split("\n")[0]);
      assert.equal(h.facts.pieces, 1, h.reply.split("\n")[0]);
      assert.ok(h.facts.inside_cm3 < 0.01);
      assert.ok(
        h.parts.some(
          (p) => (p.kind === "clump" || p.kind === "drape") && p.guide,
        ),
      );
    }
});

test("a feathered hairline thins to nothing, wedge tips pass it, a parting is a valley", async () => {
  const cap = {
    part: "cap" as const,
    top: 0.012,
    feather: 0.12,
    parting: { u: 0, from: 0.1, to: 1, width: 7 },
  };
  assert.ok(capThickness(cap, 90, 1) < 0.05 * capThickness(cap, 90, 0.5));
  assert.ok(capThickness(cap, 0, 0.5) < 0.3 * capThickness(cap, 20, 0.5));
  const lib = await loadMesh();
  const h = await buildHair(
    {
      name: "tips",
      parts: [{ ...cap, tips: [{ u: [0, 30], count: 2, length: 0.008 }] }],
    },
    female,
    { lib },
  );
  assert.ok(h.facts.closed, h.reply);
  let past = 0;
  for (let i = 0; i < h.positions.length; i += 3) {
    const [u, v] = h.frame.uvOf([
      h.positions[i],
      h.positions[i + 1],
      h.positions[i + 2],
    ]);
    if (Math.abs(u) < 30 && v > 1.04) past++;
  }
  assert.ok(past > 2, `${past} tip corners past the front line`);
});

test("scalp paint feathers past the line in the root tone; beard paint grows from the patch", async () => {
  const lib = await loadMesh();
  const skin = paintSkin(
    male,
    { size: 256, uv: male.carried.uv! },
    { tone: 0.5 },
  );
  const h = await buildHair(HAIR_STYLES.swept_back, male, { lib });
  const hard = paintScalp(male, skin, h.frame, { cover: 0.85 });
  const soft = paintScalp(male, skin, h.frame, {
    cover: 0.85,
    feather: [0.85, 1.15],
  });
  const changed = (m: Uint8ClampedArray) => {
    let n = 0;
    for (let i = 0; i < m.length; i += 4)
      if (Math.abs(m[i] - skin.baseColor[i]) > 6) n++;
    return n;
  };
  assert.ok(
    changed(soft.baseColor) > changed(hard.baseColor),
    "the feather reaches past the line",
  );
  const b = await buildHair(BEARDS.full_beard, male, { lib });
  const bp = paintBeard(male, skin, b, { cover: 0.6 });
  assert.ok(
    bp.painted > 30 && changed(bp.baseColor) > 500,
    String(bp.lines.at(-1)),
  );
  assert.throws(
    () =>
      paintBeard(
        male,
        skin,
        { ...b, statement: { parts: [] } },
        { cover: 0.5 },
      ),
    /no patch part/,
  );
});

test("plaits of three strands join the cap in one closed piece with ties", async () => {
  const lib = await loadMesh();
  // the braids style: two plaits gathered from the cap, each tied
  const h = await buildHair(HAIR_STYLES.braids, female, { lib });
  assert.ok(h.facts.closed && h.facts.pieces === 1, h.reply.split("\n")[0]);
  assert.ok(h.records.some((r) => r.kind === "tie"));
  assert.equal(
    h.parts.filter((p) => p.kind === "braid" && p.bones > 0).length,
    2,
  );
});

test("motion: hair follows a head turn and the expressions without entering the body", async () => {
  const lib = await loadMesh();
  const m = withHumanMorphs(female).fixed;
  const rig = baseRig(m, { correctives: false });
  const h = await buildHair(HAIR_STYLES.swept_back, m, { lib });
  const r = await hairMotionCheck([h], m, rig, {
    lib,
    motions: HAIR_MOTIONS.filter((x) =>
      ["turn 60", "jaw open"].includes(x.name),
    ),
  });
  for (const row of r.rows) {
    assert.ok(row.overlap_cm3 < 0.5, `${row.motion}: ${row.overlap_cm3} cm3`);
    assert.ok(
      row.overlap_cm3 <= row.raw_cm3 + 0.01,
      "the corrective never adds overlap",
    );
  }
  // the expressions leave the hair uncrossed (a turn still leaves a few: see the note)
  const jaw = r.rows.find((x) => x.motion === "jaw open")!;
  assert.equal(jaw.crossings, 0, `jaw open: ${jaw.crossings} crossings`);
  assert.match(r.reply, /collision corrective/);
});
