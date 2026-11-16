// Hair as its own faceted meshes: the scalp frame and hairline from landmarks, the hair statement
// built into one closed solid fitted to the scalp, on both bases and on morphed people.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { PEOPLE, withHumanMorphs } from "../../../src/core3d/human/morphs.ts";
import { landmarkAt, posed } from "../../../src/core3d/soft/fixed/index.ts";
import { scalpFrame } from "../../../src/core3d/human/hair/frame.ts";
import { buildHair } from "../../../src/core3d/human/hair/build.ts";
import { HAIR_STYLES, BEARDS } from "../../../src/core3d/human/hair/styles.ts";
import { paintScalp } from "../../../src/core3d/human/hair/paint.ts";
import { paintSkin } from "../../../src/core3d/human/skin.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";

const female = loadBase("female");
const male = loadBase("male");

test("the hairline is a closed curve through stated points, on both bases", () => {
  for (const f of [female, male]) {
    const fr = scalpFrame(f, { front: 0.07 });
    const eye = landmarkAt(f, "left_eye");
    const front = fr.points.find((p) => p.name === "front")!;
    assert.ok(
      Math.abs(front.at[1] - (eye[1] + 0.07)) < 0.002,
      "front line 70 mm above the eyes",
    );
    const loop = fr.curve(36);
    assert.equal(loop.length, 36);
    // closed: the loop's last point is next to its first
    const gap = Math.hypot(...loop[0].map((x, k) => x - loop[35][k]));
    assert.ok(gap < 0.03, `loop closes (${gap})`);
    // mirror: the right half is the left's mirror
    const l = fr.point(70, 1).at,
      r = fr.point(-70, 1).at;
    assert.ok(Math.abs(l[0] + r[0]) < 0.002 && Math.abs(l[1] - r[1]) < 0.002);
    // the nape sits below the ear top, the front above the eyes
    const nape = fr.points.find((p) => p.name === "nape")!;
    assert.ok(nape.at[1] < landmarkAt(f, "left_ear_top")[1] - 0.05);
  }
});

test("the scalp coordinate round-trips and follows a morphed head", () => {
  const fr = scalpFrame(male);
  for (const [u, v] of [
    [0, 0.5],
    [60, 0.8],
    [-120, 0.9],
    [180, 1],
  ]) {
    const [u2, v2] = fr.uvOf(fr.point(u, v).at);
    assert.ok(
      Math.abs(u2 - u) < 0.5 ||
        (Math.abs(Math.abs(u) - 180) < 1 && Math.abs(Math.abs(u2) - 180) < 1),
    );
    assert.ok(Math.abs(v2 - v) < 0.01);
  }
  // a body moved up 0.12 m: the hairline moves with it
  const up = Float64Array.from(male.positions, (x, i) =>
    i % 3 === 1 ? x + 0.12 : x,
  );
  const a = fr.point(0, 1).at,
    b = scalpFrame(male, {}, up).point(30, 1).at,
    c = fr.point(30, 1).at;
  assert.ok(
    Math.abs(b[1] - c[1] - 0.12) < 1e-6 && Math.abs(b[2] - c[2]) < 1e-6,
  );
  // a morphed person (wide jaw, heavy build) gets its own frame on its own surface
  const m = withHumanMorphs(male).fixed;
  const P = posed(m, PEOPLE.male.heavy) as Float64Array;
  const moved = scalpFrame(m, {}, P);
  assert.ok(Math.abs(moved.point(0, 1).at[1] - a[1]) < 0.01);
});

test("a style builds one closed solid fitted to the scalp, inside the budget", async () => {
  const lib = await loadMesh();
  for (const f of [female, male]) {
    const h = await buildHair(HAIR_STYLES.crop, f, { lib });
    assert.ok(h.facts.closed, h.reply);
    assert.ok(Math.abs(h.facts.inside_cm3) < 0.01, "never through the scalp");
    assert.ok(h.facts.inBudget, h.reply);
    assert.ok(h.facts.volume_cm3 > 100);
    assert.equal(h.facts.ears, "clear");
    assert.equal(h.colour.length, h.triangles.length);
  }
});

test("locks and a tied tail stay in budget; the reply names what failed", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.low_tail, female, { lib });
  assert.ok(h.facts.closed && h.facts.inBudget, h.reply);
  assert.ok(
    h.parts.some((p) => p.bones === 3 && p.path),
    "the tail carries its bone path",
  );
  await assert.rejects(
    buildHair({ name: "x", parts: [{ part: "wig" } as never] }, female, {
      lib,
    }),
    /part 0 "wig" is unknown; use cap, lock/,
  );
  await assert.rejects(
    buildHair({ name: "x", parts: [{ part: "cap", top: 3 }] }, female, { lib }),
    /top 3 m is outside 0 to 1.2 m/,
  );
});

test("every library style and beard builds closed, outside the body and in its budget on both bases", async () => {
  const lib = await loadMesh();
  for (const st of [...Object.values(HAIR_STYLES), ...Object.values(BEARDS)])
    for (const f of [female, male]) {
      const h = await buildHair(st, f, { lib });
      assert.ok(h.facts.closed && h.facts.inBudget, h.reply.split("\n")[0]);
      assert.ok(
        h.facts.inside_cm3 < 0.01,
        `${st.name}: inside ${h.facts.inside_cm3}`,
      );
      assert.equal(h.facts.eyes, "clear", st.name);
    }
});

test("a buzz paints the scalp inside the hairline, a fade runs out down the sides", async () => {
  const lib = await loadMesh();
  const skin = paintSkin(
    male,
    { size: 256, uv: male.carried.uv! },
    { tone: 0.5 },
  );
  const buzz = await buildHair(HAIR_STYLES.buzz, male, { lib });
  const b = paintScalp(
    male,
    skin,
    buzz.frame,
    HAIR_STYLES.buzz.paint!,
    HAIR_STYLES.buzz.colour,
  );
  const fade = await buildHair(HAIR_STYLES.fade, male, { lib });
  const fd = paintScalp(
    male,
    skin,
    fade.frame,
    HAIR_STYLES.fade.paint!,
    HAIR_STYLES.fade.colour,
  );
  assert.ok(b.painted > 20);
  const shift = (m: Uint8ClampedArray) => {
    let s = 0;
    for (let i = 0; i < m.length; i += 4)
      s += Math.abs(m[i] - skin.baseColor[i]);
    return s;
  };
  assert.ok(shift(b.baseColor) > 1000);
  assert.ok(
    shift(fd.baseColor) < shift(b.baseColor),
    "the fade tints less than the buzz",
  );
  assert.throws(
    () => paintScalp(male, skin, buzz.frame, { cover: 2 }),
    /cover 2 is outside 0 to 1/,
  );
});
