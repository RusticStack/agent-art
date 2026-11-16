// Automatic weights by heat spread with the gap and reach rules, at most four bones per vertex,
// normalised; the reply names the unclear places.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildBlend } from "../../../src/core3d/soft/blend.ts";
import {
  autoWeights,
  buildSkeleton,
  checkWeights,
  shareOf,
  weightPicture,
} from "../../../src/core3d/rig/index.ts";
import { tube } from "./rigshapes.ts";

const arm = () =>
  buildSkeleton({
    bones: [
      { name: "upper", head: [0, 0, 0], tail: [0.3, 0, 0], bend: [0, 0, 1] },
      {
        name: "lower",
        parent: "upper",
        head: [0.3, 0, 0],
        tail: [0.6, 0, 0],
        bend: [0, 0, 1],
      },
    ],
  }).skeleton;

test("weights: heat on a tube: each end to its bone, a blend at the joint, normalised, at most four", () => {
  const m = tube();
  const sk = arm();
  const r = autoWeights(m, sk);
  const nv = m.positions.length / 3;
  assert.deepEqual(checkWeights(r.weights, nv, 2), []);
  let mid = 0;
  for (let v = 0; v < nv; v++) {
    const x = m.positions[3 * v];
    const u = shareOf(r.weights, v, 0),
      l = shareOf(r.weights, v, 1);
    if (x < 0.12) assert.ok(u > 0.97, `x ${x}: upper ${u}`);
    if (x > 0.48) assert.ok(l > 0.97, `x ${x}: lower ${l}`);
    if (Math.abs(x - 0.3) < 0.01) {
      mid++;
      assert.ok(u > 0.3 && u < 0.7, `joint x ${x}: upper ${u}`);
    }
  }
  assert.ok(mid >= 12);
  assert.match(
    r.reply,
    /^weights \(heat, gap rule on, reach 1 limb radii\): 302 vertices, 1\.\d\d bones per vertex \(at most 4\)/,
  );
  assert.match(r.reply, /every vertex sees a bone/);
  // the simple method for comparison: one bone each, a hard step at the joint
  const n = autoWeights(m, sk, { method: "nearest" });
  assert.match(n.reply, /1\.00 bones per vertex/);
});

test("weights: the gap rule keeps one leg's weight off the other; the reach rule keeps it off the waist", async () => {
  const k = await MeshKernel.load();
  const body = buildBlend(k, "legs", {
    detail: 0.012,
    primitives: [
      {
        kind: "box",
        name: "hips",
        center: [0, 1.05, 0],
        size: [0.26, 0.3, 0.18],
        rounding: 0.04,
      },
      {
        kind: "capsule",
        name: "leg.L",
        a: [0.075, 0.95, 0],
        b: [0.075, 0.1, 0],
        radius: 0.06,
        blend: 0.02,
      },
      {
        kind: "capsule",
        name: "leg.R",
        a: [-0.075, 0.95, 0],
        b: [-0.075, 0.1, 0],
        radius: 0.06,
        blend: 0.02,
      },
    ],
  }).mesh;
  const sk = buildSkeleton({
    mirror: "left",
    bones: [
      { name: "hips", head: [0, 0.92, 0], tail: [0, 1.2, 0] },
      {
        name: "leg.L",
        parent: "hips",
        head: [0.075, 0.92, 0],
        tail: [0.075, 0.1, 0],
        bend: [0, 0, 1],
      },
    ],
  }).skeleton;
  const L = sk.byName.get("leg.L")!,
    R = sk.byName.get("leg.R")!;
  const P = body.positions;
  const worst = (w: ReturnType<typeof autoWeights>) => {
    let cross = 0,
      waist = 0;
    for (let v = 0; v < P.length / 3; v++) {
      const [x, y] = [P[3 * v], P[3 * v + 1]];
      if (x > 0.02 && y < 0.85)
        cross = Math.max(cross, shareOf(w.weights, v, R));
      if (y > 1.12)
        waist = Math.max(
          waist,
          shareOf(w.weights, v, L),
          shareOf(w.weights, v, R),
        );
    }
    return { cross, waist };
  };
  const on = worst(autoWeights(body, sk));
  const off = worst(autoWeights(body, sk, { gap: false, reach: 0 }));
  assert.equal(on.cross, 0, "no right-leg weight on the left leg");
  assert.ok(
    off.cross > 0.02,
    `without the rules the right leg bleeds ${off.cross}`,
  );
  assert.equal(on.waist, 0, "no leg weight above the hip block's middle");
  assert.ok(
    off.waist > 0.02,
    `without the reach rule the legs weigh on the waist ${off.waist}`,
  );
});

test("weights: the reply names places with no clear owner", () => {
  const m = tube();
  const r = autoWeights(m, arm(), { unclear: 0.9 });
  assert.match(
    r.reply,
    /no clear owner \(largest share under 0\.9, or sees no bone\): \d+ vertices: \d+ at lower\/upper near \[0\.3/,
  );
  assert.equal(r.unclear.length, 1);
});

test("weights: the weight picture is one copy per bone, white to red by share, named by marks", () => {
  const m = tube();
  const sk = arm();
  const r = autoWeights(m, sk);
  const pic = weightPicture(m, sk, r.weights, ["upper", "lower"]);
  const T = m.triangles.length / 3;
  assert.equal(pic.look.indices.length, 2 * T * 3);
  assert.deepEqual(
    pic.marks.map((x) => x.name),
    ["upper", "lower"],
  );
  // the first copy's start is red for upper; the second copy's start is blue (no share)
  const first = pic.look.faceColors.slice(0, 3);
  const second = pic.look.faceColors.slice(T * 3, T * 3 + 3);
  assert.ok(
    first[0] > 0.9 && first[2] < 0.2,
    `upper at x 0 is red: ${[...first]}`,
  );
  assert.ok(
    second[2] > 0.5 && second[0] < 0.5,
    `lower at x 0 is blue: ${[...second]}`,
  );
  assert.throws(
    () => weightPicture(m, sk, r.weights, ["nope"]),
    /weight picture: "nope" is not a bone/,
  );
  // a close-up of the joint in a grid: only faces in the box, the second copy one row down
  const near = weightPicture(m, sk, r.weights, ["upper", "lower"], {
    columns: 1,
    box: [
      [0.2, -1, -1],
      [0.4, 1, 1],
    ],
  });
  assert.ok(near.look.indices.length < pic.look.indices.length / 2);
  assert.ok(near.marks[1].at[1] < near.marks[0].at[1] - 0.1);
  assert.equal(near.marks[1].at[0], near.marks[0].at[0]);
  assert.throws(
    () =>
      weightPicture(m, sk, r.weights, ["upper"], {
        box: [
          [5, 5, 5],
          [6, 6, 6],
        ],
      }),
    /holds no face of the body/,
  );
});
