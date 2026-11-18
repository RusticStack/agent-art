// Hair on chains: shoulder_loose as a cap and separate lofted clumps (six-corner lens rings at
// every joint and bone middle), each clump on its own short chain of hair bones or following the
// two nearest; ring-rigid weights; the chains, springs and colliders written into the glb.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { paintSkin } from "../../../src/core3d/human/skin.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import {
  buildHair,
  hairRig,
  personGlb,
  ringShares,
  loftsOf,
  HAIR_STYLES,
  TIP_MIN,
} from "../../../src/core3d/human/hair/index.ts";

const female = loadBase("female");
const male = loadBase("male");

test("ring shares: a joint ring is half each bone, a middle ring all its bone, the cap part the head", () => {
  assert.deepEqual(ringShares(-1, 4), [[-1, 1]]);
  assert.deepEqual(ringShares(0, 4), [
    [0, 0.5],
    [-1, 0.5],
  ]);
  assert.deepEqual(ringShares(0.5, 4), [[0, 1]]);
  assert.deepEqual(ringShares(1, 4), [
    [1, 0.5],
    [0, 0.5],
  ]);
  assert.deepEqual(ringShares(4, 4), [[3, 1]]);
  const row = loftsOf({
    part: "lofts",
    from: [0, 0.9],
    to: [0, 0.4],
    count: 3,
    length: 0.3,
    width: 0.06,
  });
  assert.equal(row.length, 3);
  assert.equal(row[0].bones, 5, "one bone per 60 mm");
  assert.ok(Math.abs(row[0].thick - 0.018) < 1e-9, "0.3 of the width");
});

test("shoulder_loose on chains: closed pieces, none crossing itself, none in the body, no spikes, in budget, at most 40 hair bones", async () => {
  const lib = await loadMesh();
  for (const f of [female, male]) {
    const h = await buildHair(HAIR_STYLES.shoulder_loose, f, { lib });
    const line = h.reply.split("\n").slice(0, 3).join(" | ");
    assert.ok(h.facts.closed && h.facts.inBudget, line);
    assert.equal(h.facts.crossings, 0, line);
    assert.ok(h.facts.inside_cm3 <= 0.2, line);
    assert.ok(h.facts.pieces >= 15, line);
    for (const t of h.tips) assert.ok(t.length >= TIP_MIN, line);
    const chained = h.parts.filter((p) => p.kind === "loft" && p.bones > 0);
    const bones = chained.reduce((s, p) => s + p.bones, 0);
    assert.ok(
      chained.length >= 8 && bones <= 40,
      `${chained.length} chains, ${bones} bones`,
    );
    // a loft that follows names two chained lofts whose shares sum to 1
    for (const p of h.parts.filter((q) => q.follow)) {
      const s = p.follow!.reduce((a, [, w]) => a + w, 0);
      assert.ok(Math.abs(s - 1) < 1e-9);
      for (const [i] of p.follow!) assert.ok(h.parts[i].bones > 0);
    }
  }
});

test("ring-rigid weights: the six corners of every loft ring share the same bones and shares", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.shoulder_loose, female, { lib });
  const rig = baseRig(female, { correctives: false });
  const r = hairRig([h], rig.skeleton, {
    triangles: female.triangles,
    weights: rig.weights,
  });
  const nv = h.positions.length / 3;
  let v0 = 0;
  while (Number.isNaN(h.loftX![v0])) v0++;
  let rings = 0;
  for (let v = v0; v + 5 < nv; v += 6) {
    const key = (u: number) =>
      [0, 1, 2, 3]
        .map(
          (k) =>
            `${r.weights.joints[u * 4 + k]}:${r.weights.shares[u * 4 + k].toFixed(6)}`,
        )
        .join(",");
    for (let k = 1; k < 6; k++)
      assert.equal(key(v + k), key(v), `ring at ${v}`);
    rings++;
  }
  assert.ok(rings > 100, `${rings} rings`);
  assert.match(r.lines[0], /ring-rigid/);
});

test("the person glb carries the hair physics: chains of bones in the skin, springs, colliders", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.shoulder_loose, female, { lib });
  const skin = paintSkin(
    female,
    { size: 256, uv: female.carried.uv! },
    { tone: 0.4 },
  );
  const rig = baseRig(female, { correctives: false });
  const g = personGlb(female, skin, [h], {
    rig: { skeleton: rig.skeleton, weights: rig.weights },
  });
  const ph = g.physics!;
  assert.equal(ph.version, 1);
  assert.ok(ph.chains.length >= 8);
  assert.equal(ph.colliders.length, 6);
  for (const c of ph.chains) {
    assert.equal(c.joints.length, c.radius.length);
    assert.equal(c.joints.length, c.stiffness.length);
  }
  assert.ok(ph.chains.some((c) => c.links?.length));
  // the JSON chunk of the file holds it
  const bytes = new Uint8Array(g.glb as ArrayLike<number> as Uint8Array);
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + len)),
  );
  assert.equal(json.asset.extras.hairPhysics.chains.length, ph.chains.length);
  const names = new Set(json.nodes.map((n: { name: string }) => n.name));
  for (const c of ph.chains)
    for (const j of c.joints) assert.ok(names.has(j), j);
  assert.match(g.reply, /hair physics: \d+ chain/);
});
