// H3: the real base body bends. Joints from the carried weights' blend bands, the finger rule,
// correctives driven by joint angle (fewer crossings, weights at their keys), fingers closed to
// contact on a cylinder, the rig with correctives in a .glb read back and posed from the file
// alone, and a first-person cut closed at the cut. Computed from regions and bones only, so it
// holds for both bases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { toRegionMesh } from "../../../src/core3d/soft/fixed/index.ts";
import { loadBase } from "../../../src/core3d/human/base.ts";
import {
  BENDS,
  baseRig,
  baseSkeleton,
  editCorrective,
} from "../../../src/core3d/human/rig.ts";
import {
  buildClip,
  closeFingers,
  correctiveWeights,
  crossings,
  cutPart,
  cutWeights,
  cylinderMesh,
  forward,
  glbRig,
  objectDepth,
  poseGlb,
  sampleClip,
  skinLinear,
  skinWithCorrectives,
  solvePose,
} from "../../../src/core3d/rig/index.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";
import { shareOf } from "../../../src/core3d/rig/weights.ts";

const withBody = (f: ReturnType<typeof loadBase>) => ({ f, ...baseRig(f) });
const rigs = {
  female: withBody(loadBase("female")),
  male: withBody(loadBase("male")),
};

test("joints sit in the carried blend bands, in order down the arm, for both bases", () => {
  for (const sex of ["female", "male"] as const) {
    const { skeleton: sk, reply } = baseSkeleton(loadBase(sex));
    assert.match(reply, /band/);
    const head = (n: string) => sk.bones[sk.byName.get(n)!].head;
    const y = ["upper_arm.L", "forearm.L", "forearm_twist.L", "hand.L"].map(
      (n) => head(n)[0],
    );
    for (let i = 1; i < y.length; i++)
      assert.ok(y[i] > y[i - 1], `${sex} arm runs outward`);
    // mirror: the right elbow is the left one across X = 0
    const l = head("forearm.L"),
      r = head("forearm.R");
    assert.ok(Math.abs(l[0] + r[0]) < 1e-9 && Math.abs(l[1] - r[1]) < 1e-9);
  }
});

test("finger rule: no finger segment takes weight from a neighbouring finger", () => {
  const { f, skeleton: sk, weights: w } = rigs.female;
  const idx = ["index_1.L", "index_2.L", "index_3.L"].map((n) =>
    sk.byName.get(n)!,
  );
  const mid = ["middle_1.L", "middle_2.L", "middle_3.L"].map((n) =>
    sk.byName.get(n)!,
  );
  let checked = 0;
  for (const r of f.regions) {
    if (!/^left_index_[23]$/.test(r.name) && !/^left_middle_[23]$/.test(r.name))
      continue;
    const other = r.name.includes("index") ? mid : idx;
    for (const v of r.vertices) {
      checked++;
      for (const b of other)
        assert.equal(shareOf(w, v, b), 0, `${r.name} vertex ${v}`);
    }
  }
  assert.ok(checked > 10, `checked ${checked} finger vertices`);
});

test("correctives lower the crossings at elbow 90 and knee 120 and weigh 1 at their key", () => {
  for (const sex of ["female", "male"] as const) {
    const { f, skeleton: sk, weights: w, correctives } = rigs[sex];
    const mesh = { positions: f.positions, triangles: f.triangles };
    for (const name of ["elbow 90", "knee 120"]) {
      const pose = solvePose(sk, BENDS.find((b) => b.name === name)!.pose).pose;
      const plain = skinLinear(f.positions, w, forward(sk, pose));
      const fixed = skinWithCorrectives(
        mesh,
        sk,
        w,
        pose,
        correctives,
      ).positions;
      const a = crossings(plain, f.triangles).count,
        b = crossings(fixed, f.triangles).count;
      assert.ok(b <= a && b <= 2, `${sex} ${name}: ${a} -> ${b} crossings`);
    }
    const elbow = correctives.find(
      (c) => c.driver.bone === "forearm.L" && c.driver.angles.x === 90,
    );
    assert.ok(elbow, "an elbow 90 corrective");
    const at = solvePose(sk, {
      name: "k",
      bones: { "upper_arm.L": { x: 30 }, "forearm.L": { x: 90 } },
    }).pose;
    const wAt = correctiveWeights(sk, at, [elbow!]);
    assert.ok(Math.abs(wAt[0] - 1) < 1e-6, `weight at key ${wAt[0]}`);
    const rest = solvePose(sk, { name: "rest" }).pose;
    assert.equal(correctiveWeights(sk, rest, [elbow!])[0], 0);
  }
});

test("a corrective takes H1 sculpt statements", () => {
  const { f, correctives } = rigs.female;
  const c = correctives.find((x) => x.driver.bone === "forearm.L")!;
  const r = editCorrective(f, c, [
    {
      sculpt: "inflate",
      where: { landmark: "left_elbow" },
      radius: 0.02,
      amount: 0.004,
    },
  ]);
  assert.ok(
    r.corrective.vertices > c.vertices || r.corrective.largest !== c.largest,
    r.reply,
  );
  assert.equal(r.corrective.name, c.name);
});

test("fingers close on a cylinder until they touch, none ends inside it", () => {
  const { f, skeleton: sk, weights: w, correctives } = rigs.female;
  const mesh = { positions: f.positions, triangles: f.triangles };
  const h = { mesh, sk, w, correctives };
  const flat = solvePose(sk, { name: "flat" }).pose;
  const posed = forward(sk, flat);
  const hand = posed.world[sk.byName.get("hand.L")!];
  // a cylinder across the palm, a little in front of it
  const palm = skinWithCorrectives(mesh, sk, w, flat, correctives).positions;
  void palm;
  const c0 = hand.t as V3;
  const cyl = {
    kind: "cylinder" as const,
    name: "bar",
    centre: [c0[0] + 0.05, c0[1] - 0.02, c0[2] + 0.045] as V3,
    axis: [0, 0, 1] as V3,
    radius: 0.017,
    length: 0.2,
  };
  void cylinderMesh;
  const r = closeFingers(h, flat, "L", {
    object: cyl,
    fingers: ["index", "middle", "ring", "little"],
  });
  assert.equal(r.contacts.length, 4, r.reply);
  const P = skinWithCorrectives(mesh, sk, w, r.pose, correctives).positions;
  const handV = new Set<number>();
  for (const reg of f.regions)
    if (/^left_(index|middle|ring|little)/.test(reg.name))
      for (const v of reg.vertices) handV.add(v);
  let deepest = 0;
  const depth = objectDepth(cyl);
  for (const v of handV)
    deepest = Math.max(deepest, depth([P[3 * v], P[3 * v + 1], P[3 * v + 2]]));
  assert.ok(
    deepest < 0.001,
    `deepest finger vertex ${(deepest * 1000).toFixed(2)} mm inside`,
  );
});

test("the rig with correctives in a .glb poses from the file alone as in the toolset", () => {
  const { f, skeleton: sk, weights: w, correctives } = rigs.male;
  const { clip } = buildClip(sk, {
    name: "bend",
    keys: [
      { t: 0, pose: "rest" },
      {
        t: 1,
        pose: {
          name: "b",
          bones: { "upper_arm.L": { x: 30 }, "forearm.L": { x: 90 } },
        },
      },
    ],
    fps: 10,
  });
  const morphs = correctives.map((c) => ({ name: c.name, offsets: c.offsets }));
  const rm = toRegionMesh(f);
  const layout = unwrap(rm, { size: 512 });
  const maps = compose(
    rm,
    layout,
    bake(rm, layout, { occlusion: false }),
    [],
    {},
    {},
    {},
  );
  const res = writeGlb(
    { mesh: rm, layout, maps, morphs },
    {
      name: "body",
      rig: glbRig(sk, w, {
        clips: [clip],
        morphs: { names: morphs.map((m) => m.name), correctives },
      }),
    },
  );
  const back = readGlb(res.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  assert.equal(back.rig?.targets?.length, correctives.length);
  assert.ok(back.rig?.clips[0].morphWeights);
  const key = (a: ArrayLike<number>, v: number) =>
    `${Math.round(a[3 * v] * 1e5)},${Math.round(a[3 * v + 1] * 1e5)},${Math.round(a[3 * v + 2] * 1e5)}`;
  const at = new Map<string, number>();
  for (let v = 0; v < f.positions.length / 3; v++)
    at.set(key(f.positions, v), v);
  for (const t of [0.5, 1]) {
    const mine = skinWithCorrectives(
      { positions: f.positions, triangles: f.triangles },
      sk,
      w,
      sampleClip(sk, clip, t),
      correctives,
    ).positions;
    const got = poseGlb(back, "bend", t).positions;
    let worst = 0;
    for (let v = 0; v < got.length / 3; v++) {
      const u = at.get(key(back.rig!.positions, v));
      if (u === undefined) continue;
      for (let c = 0; c < 3; c++)
        worst = Math.max(worst, Math.abs(got[3 * v + c] - mine[3 * u + c]));
    }
    assert.ok(worst < 1e-5, `t ${t}: ${(worst * 1000).toFixed(4)} mm`);
  }
});

test("a part cut out of the body is closed at the cut and keeps whole weights", () => {
  const { f, skeleton: sk, weights: w } = rigs.female;
  const forearm = sk.bones[sk.byName.get("forearm.L")!].head;
  const part = cutPart(
    { positions: f.positions, triangles: f.triangles },
    (v) => f.positions[3 * v] > forearm[0],
  );
  assert.ok(part.loops.length >= 1);
  // every edge shared by exactly two triangles, in opposite directions
  const e = new Map<string, number>();
  const T = part.triangles;
  for (let i = 0; i < T.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[i + k],
        b = T[i + ((k + 1) % 3)];
      e.set(`${a},${b}`, (e.get(`${a},${b}`) ?? 0) + 1);
    }
  for (const [k, n] of e) {
    const [a, b] = k.split(",");
    assert.equal(n, 1, `edge ${k} used ${n} times`);
    assert.equal(e.get(`${b},${a}`), 1, `edge ${k} has no partner`);
  }
  const pw = cutWeights(part, w, sk.bones.length);
  for (let v = 0; v < part.from.length; v++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += pw.shares[v * 4 + k];
    assert.ok(Math.abs(s - 1) < 1e-4, `vertex ${v} shares sum ${s}`);
  }
});
