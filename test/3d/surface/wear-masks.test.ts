// The masks the wear layers share: near edges, near named faces, exposure to a direction (with
// the model's shadow), a hand-contact box or sphere, a plane of any direction, noise, a noise
// breakup, and any / all / minus; each mask kept for a mask sheet when asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { maskPicture } from "../../../src/core3d/surface/masks.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

async function setup() {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: { rays: 8 } });
  const run = (by: object[]) =>
    compose(mesh, l, b, [{ id: "m", kind: "mask", by } as LayerSpec], {
      showMasks: true,
    }).masks!.m;
  return { mesh, b, run };
}

const mean = (
  b: { covered: Uint8Array },
  m: Float32Array,
  f: (i: number) => boolean,
) => {
  let s = 0,
    n = 0;
  for (let i = 0; i < m.length; i++)
    if (b.covered[i] && f(i)) {
      s += m[i];
      n++;
    }
  return n ? s / n : NaN;
};

test("masks: edge, distance to named faces and exposure with the model's shadow", async () => {
  const { b, run, mesh } = await setup();
  const names = mesh.regions.map((r) => r.name);
  const face = (i: number) => names[b.face[i]] ?? "";
  // near convex edges: the chamfer strips are 1, the middle of the big top face 0
  const e = run([{ edge: { within_mm: 2 } }]);
  const top = (i: number) =>
    face(i) === "blk:base.top" &&
    Math.abs(b.position[i * 3 + 2]) < 0.012 &&
    Math.abs(b.position[i * 3]) < 0.012;
  assert.ok(
    mean(b, e, (i) => face(i).startsWith("fin:")) > 0.6,
    "chamfers near edges",
  );
  // the pocket's middle is far from every edge
  const d = run([{ distance: { to: { name: "bs:*" }, within_mm: 5 } }]);
  assert.equal(
    mean(b, d, (i) => face(i).startsWith("bs:")),
    1,
    "the boss itself is 1",
  );
  let near = 0,
    far = 0;
  for (let i = 0; i < d.length; i++) {
    if (!b.covered[i] || face(i).startsWith("bs:")) continue;
    if (d[i] > 0.05) near++;
    if (d[i] > 0 && Math.hypot(b.position[i * 3], b.position[i * 3 + 2]) > 0.04)
      far++;
  }
  assert.ok(near > 50, `texels near the boss ${near}`);
  assert.equal(far, 0, "nothing 40 mm away");
  // exposure up: tops 1, sides 0, the pocket floor shaded by the boss? at least open, the bottom 0
  const x = run([{ exposure: { direction: [0, 1, 0] } }]);
  assert.ok(mean(b, x, top) > 0.95, "the top faces up");
  assert.equal(
    mean(b, x, (i) => b.normal[i * 3 + 1] < -0.9),
    0,
    "the bottom never",
  );
  // the pocket floor round the boss: the boss shades nothing straight up, so open; with the
  // direction low over the top the pocket walls shade part of the floor
  const low = run([{ exposure: { direction: [0, 0.3, 1] } }]);
  const lowNoShadow = run([
    { exposure: { direction: [0, 0.3, 1], shadow: false } },
  ]);
  const floor = (i: number) => face(i) === "pk:floor";
  assert.ok(
    mean(b, low, floor) < mean(b, lowNoShadow, floor) - 0.05,
    "the pocket's wall casts its shadow on the floor",
  );
  void e;
});

test("masks: box and sphere zones, a plane of any direction, any / minus, noise and breakup", async () => {
  const { b, run } = await setup();
  const box = run([
    { box: { min: [-0.02, 0, -0.1], max: [0.02, 0.1, 0.1] }, soft: 0.002 },
  ]);
  // a sphere on the block's top corner
  const hi = [0, 1, 2].map((a) => {
    let m = -1;
    for (let i = 0; i < b.covered.length; i++)
      if (b.covered[i]) m = Math.max(m, b.position[i * 3 + a]);
    return m;
  }) as [number, number, number];
  const sph = run([{ sphere: { centre: hi, radius: 0.01 } }]);
  for (let i = 0; i < box.length; i++) {
    if (!b.covered[i]) continue;
    const x = b.position[i * 3];
    if (Math.abs(x) < 0.017) assert.equal(box[i], 1);
    if (Math.abs(x) > 0.023) assert.equal(box[i], 0);
  }
  assert.ok(mean(b, sph, (i) => sph[i] > 0) > 0.3);
  // a tilted plane: height along [1, 1, 0]
  const pl = run([{ height: { axis: [1, 1, 0], from: 0.03, to: 1 } }]);
  for (let i = 0; i < pl.length; i += 7) {
    if (!b.covered[i]) continue;
    const h = (b.position[i * 3] + b.position[i * 3 + 1]) / Math.SQRT2;
    if (h > 0.032) assert.ok(pl[i] > 0.99);
    if (h < 0.028) assert.ok(pl[i] < 0.01);
  }
  // any = the larger, minus takes away
  const any = run([
    {
      any: [
        { box: { min: [-0.02, 0, -0.1], max: [0.02, 0.1, 0.1] }, soft: 0.002 },
        { sphere: { centre: hi, radius: 0.01 } },
      ],
    },
  ]);
  const minus = run([
    {
      box: { min: [-0.02, 0, -0.1], max: [0.02, 0.1, 0.1] },
      minus: { height: { axis: "y", from: 0.03, to: 1 } },
    },
  ]);
  let both = 0;
  for (let i = 0; i < any.length; i++) {
    if (!b.covered[i]) continue;
    assert.ok(Math.abs(any[i] - Math.max(box[i], sph[i])) < 0.02);
    if (b.position[i * 3 + 1] > 0.035) assert.equal(minus[i], 0);
    if (any[i] > 0) both++;
  }
  assert.ok(both > 1000);
  // noise: patches about the stated size; breakup turns a smooth fade into a ragged hard edge
  const n = run([{ noise: { scale_mm: 5, seed: 3 } }]);
  let on = 0,
    tot = 0;
  for (let i = 0; i < n.length; i++)
    if (b.covered[i]) {
      tot++;
      if (n[i] > 0.5) on++;
    }
  assert.ok(on > tot * 0.1 && on < tot * 0.7, `noise share ${on / tot}`);
  const fade = run([{ height: { axis: "x", from: 0, to: 0.12 }, soft: 0.06 }]);
  const broken = run([
    {
      height: { axis: "x", from: 0, to: 0.12 },
      soft: 0.06,
      breakup: { scale_mm: 4, amount: 0.5 },
    },
  ]);
  let mid = 0,
    midB = 0;
  for (let i = 0; i < fade.length; i++) {
    if (!b.covered[i]) continue;
    if (fade[i] > 0.15 && fade[i] < 0.85) mid++;
    if (broken[i] > 0.15 && broken[i] < 0.85) midB++;
  }
  assert.ok(midB < mid * 0.3, `soft texels ${mid}, after breakup ${midB}`);
  // a mask sheet
  const pic = maskPicture(b, broken);
  assert.equal(pic.length, b.size * b.size * 4);
});

test("masks: a bad term is refused with what works", async () => {
  const { run } = await setup();
  assert.throws(
    () => run([{ edge: { within_mm: 0 } }]),
    /edge within_mm 0 must be 0 to 100/,
  );
  assert.throws(
    () => run([{ exposure: { direction: [0, 0, 0] } }]),
    /direction \[x, y, z\]/,
  );
  assert.throws(() => run([{ box: { min: [0, 0] } }]), /box needs min and max/);
  assert.throws(
    () => run([{ height: { axis: "w", from: 0, to: 1 } }]),
    /x, y, z or a direction/,
  );
});
