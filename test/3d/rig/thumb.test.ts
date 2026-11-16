// Thumb opposition: the base bone's stated path stays inside the skeleton's limits, the pinch
// brings the pads together, the fist lays the thumb over the curled fingers, and a grip closes the
// thumb round the object from the other side to contact. Both bases, few crossings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import {
  closeFingers,
  closeThumb,
  crossings,
  handPose,
  openForGrip,
  skinWithCorrectives,
  solvePose,
} from "../../../src/core3d/rig/index.ts";
import {
  oppositionAngles,
  opposeThumb,
} from "../../../src/core3d/rig/thumb.ts";
import { add, norm, qRot, scl, sub } from "../../../src/core3d/rig/math.ts";

const rigs = (["female", "male"] as const).map((sex) => {
  const f = loadBase(sex);
  const r = baseRig(f);
  const mesh = { positions: f.positions, triangles: f.triangles };
  return {
    sex,
    f,
    r,
    h: { mesh, sk: r.skeleton, w: r.weights, correctives: r.correctives },
  };
});

test("the opposition path stays inside the thumb's limits and swings across the palm", () => {
  const { r } = rigs[0];
  const sk = r.skeleton;
  for (const side of ["L", "R"] as const) {
    const b = sk.bones[sk.byName.get(`thumb_1.${side}`)!];
    let lastX = -Infinity;
    for (let s = 0; s <= 1.0001; s += 0.25) {
      const a = oppositionAngles(sk, side, s);
      for (const ax of ["x", "y", "z"] as const) {
        const l = b.limits[ax]!;
        assert.ok(
          a[ax] >= l[0] - 1e-9 && a[ax] <= l[1] + 1e-9,
          `${side} ${ax} ${a[ax]} in ${l}`,
        );
      }
      assert.ok(a.x > lastX);
      lastX = a.x;
    }
  }
  // the thumb tip moves toward the little finger side as the path is walked
  const h = rigs[0].h;
  const rest = solvePose(sk, { name: "rest" });
  const tipX = (s: number) => {
    const p = opposeThumb(h, rest.pose, "L", s, 0);
    const P = skinWithCorrectives(h.mesh, sk, h.w, p, []).positions;
    let m = -Infinity;
    for (const reg of rigs[0].f.regions)
      if (reg.name === "left_thumb_3")
        for (const v of reg.vertices) m = Math.max(m, P[3 * v]);
    return m;
  };
  // 9.6 mm on the P7.2 body (10 mm and more before): the path is stated by the joint limits and
  // the new thumb's end segment is shorter, so the pinned travel moved with the body
  assert.ok(tipX(1) > tipX(0) + 0.008, `${tipX(0)} -> ${tipX(1)}`);
});

test("pinch: the thumb and index pads touch, at most 2 crossings", () => {
  for (const { sex, h, f } of rigs) {
    const r = handPose(h, "pinch", "L");
    assert.match(r.reply, /opposed/);
    const P = skinWithCorrectives(
      h.mesh,
      h.sk,
      h.w,
      r.pose,
      h.correctives,
    ).positions;
    const m = /thumb tip ([\d.]+) mm/.exec(r.reply)!;
    assert.ok(+m[1] <= 1, `${sex}: ${r.reply}`);
    assert.ok(crossings(P, f.triangles).count <= 2, `${sex} crossings`);
  }
});

// At most 3 since the P7.2 body: its index-middle knuckle web has one triangle spanning both
// finger bases (vertices on index_1 and on middle_1), which crosses the curled middle finger's
// base 3 times in any fist; a fist key, a tighter or looser finger rule, web smoothing and fanned
// knuckles were tried in the rig and none removed it (H5 note). The male thumb tip ends 4.6 mm
// from the fingers (3 mm before): on the P7.2 male hand every opposition of the thumb's base adds
// 2 thenar crossings with the curled index, so closeThumb keeps the base at rest (measured per
// opposition cap in H5).
test("fist: the thumb lies over the curled fingers, at most 3 crossings", () => {
  for (const { sex, h, f } of rigs) {
    const r = handPose(h, "fist", "L");
    const P = skinWithCorrectives(
      h.mesh,
      h.sk,
      h.w,
      r.pose,
      h.correctives,
    ).positions;
    const m = /thumb tip ([\d.]+) mm/.exec(r.reply)!;
    assert.ok(+m[1] <= (sex === "male" ? 5 : 3), `${sex}: ${r.reply}`);
    assert.ok(crossings(P, f.triangles).count <= 3, `${sex} crossings`);
  }
});

test("a grip closes the thumb round a cylinder to contact", () => {
  for (const { sex, h } of rigs) {
    const sk = h.sk;
    const rest = solvePose(sk, { name: "rest" });
    const hi = sk.byName.get("hand.L")!;
    const sock = sk.sockets.find((x) => x.name === "grip.L")!;
    const W = rest.posed.world[hi];
    const palmN = qRot(W.q, [0, 0, 1]);
    const palmPt = add(W.t, qRot(W.q, sub(sock.local, [0, 0, 0.025])));
    const cyl = {
      kind: "cylinder" as const,
      name: "bar",
      centre: add(palmPt, scl(palmN, 0.021)),
      axis: norm(qRot(W.q, sock.axis!)),
      radius: 0.017,
      length: 0.14,
    };
    const seated = openForGrip(h, rest.pose, "L", cyl, palmN);
    const f1 = closeFingers(h, seated.pose, "L", {
      fingers: ["index", "middle", "ring", "little"],
      object: seated.object,
    });
    const t = closeThumb(h, f1.pose, "L", { object: seated.object });
    assert.ok(t.gap < 0.0015 && t.gap > -0.0011, `${sex}: ${t.reply}`);
  }
});
