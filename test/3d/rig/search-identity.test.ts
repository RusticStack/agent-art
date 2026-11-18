// The grip search with less work gives the same bits: posing only the bones that move, skinning
// only the hand's vertices. Each check runs the reference path (FP_REFERENCE.full: the whole
// skeleton posed and the whole mesh skinned, as before) and the short path on seeded random
// hands (arm scale, finger angles) and parts (hand guards of random section, span, contact and
// thumb), and compares the outputs bit for bit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import { testCarbine } from "./fp-gun.ts";
import {
  FP_COMPOSITIONS,
  FP_REFERENCE,
  clonePose,
  fpBase,
  fpCompose,
  fpForward,
  fpForwardMoved,
  fpForwardPacked,
  fpPack,
  fpRig,
  fpWorldOf,
  fpSkin,
  fpSkinAt,
  placeGun,
} from "../../../src/core3d/rig/fparms.ts";
import type { FpPose, FpRig } from "../../../src/core3d/rig/fparms.ts";
import {
  graspFingers,
  graspPlace,
  partShape,
  partWithHand,
  unionData,
  unionDepth,
  unionDepth3,
  unionDepthTuple,
} from "../../../src/core3d/rig/grasp.ts";
import type { GripPart } from "../../../src/core3d/rig/grasp.ts";
import {
  boxMesh,
  cylinderMesh,
  depthData,
  objectDepth,
  objectDepth3,
  objectDepthTuple,
} from "../../../src/core3d/rig/grip.ts";
import type { GripObject } from "../../../src/core3d/rig/grip.ts";
import {
  loadKernels,
  useKernels,
} from "../../../src/core3d/backends/kernels.ts";
import type { Kernels } from "../../../src/core3d/backends/kernels.ts";
import { handShape } from "../../../src/core3d/rig/thumb.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

const rnd = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();

const f = loadBase("female");
const fr = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: fr.skeleton,
  w: fr.weights,
  correctives: fr.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;

/** Bits of every number in a value (JSON keeps a double's exact value). */
const bits = (v: unknown) =>
  JSON.stringify(v, (_k, x) =>
    x instanceof Float64Array || x instanceof Float32Array ? Array.from(x) : x,
  );

function withReference<T>(full: boolean, run: () => T): T {
  const was = FP_REFERENCE.full;
  FP_REFERENCE.full = full;
  try {
    return run();
  } finally {
    FP_REFERENCE.full = was;
  }
}

const rigs = new Map<number, FpRig>();
const rigOf = (scale: number) => {
  if (!rigs.has(scale))
    rigs.set(scale, fpRig(person, { gun: testCarbine(), eye, scale }));
  return rigs.get(scale)!;
};
const starts = new Map<FpRig, FpPose>();
const startOf = (rig: FpRig) => {
  if (!starts.has(rig))
    starts.set(
      rig,
      fpCompose(rig, FP_COMPOSITIONS.long.ready!, { fingers: false }).pose,
    );
  return starts.get(rig)!;
};

/** A hand guard of random size and grip about the test carbine's fore-end. */
function randomGuard(r: () => number): GripPart {
  const lo = between(r, 0, 0.06);
  return {
    name: "handguard",
    frame: {
      at: [between(r, -0.004, 0.004), between(r, -0.006, 0.002), 0.2],
      axis: [0, 0, 1],
      up: [0, 1, 0],
    },
    span: [lo, lo + between(r, 0.1, 0.2)],
    top: between(r, 0.02, 0.034),
    grip: {
      contact: [between(r, 0, 25), between(r, 35, 60)],
      spin: [between(r, 0, 20), between(r, 30, 55)],
      thumb: r() < 0.5 ? "side" : "opposed",
      ...(r() < 0.3 ? { fingers: [1, 2, 3] } : {}),
      ...(r() < 0.3 ? { index: "forward" as const } : {}),
    },
  };
}

test("posing only the moved bones gives the same frames as posing the whole skeleton", () => {
  const rig = rigOf(1);
  const r = rnd(7);
  const hs = handShape(rig.sides.L, "L");
  const hsR = handShape(rig.sides.R, "R");
  const sets = [
    hs.thumb,
    ...hs.fingers,
    ...hsR.fingers,
    [rig.sk.bones.findIndex((b) => b.name.startsWith("hand"))],
  ];
  for (let k = 0; k < 40; k++) {
    const pose = clonePose(startOf(rig));
    for (const a of pose.angles) {
      a.x += between(r, -10, 10);
      a.y += between(r, -5, 5);
    }
    const base = fpBase(rig, pose);
    const moved = sets[k % sets.length];
    for (const b of moved)
      pose.angles[b] = {
        x: between(r, -20, 90),
        y: between(r, -20, 20),
        z: between(r, -20, 20),
      };
    const full = fpForward(rig, pose).world;
    const part = fpForwardMoved(rig, pose, base, moved).world;
    assert.equal(bits(part), bits(full));
    // packed: the moved bones in place, and one bone's chain alone
    const pk = fpPack(rig, pose, base);
    fpForwardPacked(rig, pose, pk, moved);
    assert.equal(
      bits(Array.from(pk.world)),
      bits(full.flatMap((w) => [...w.q, ...w.t])),
    );
    for (let b = 0; b < full.length; b += 7)
      assert.equal(bits(fpWorldOf(rig, pose, b)), bits(full[b]));
  }
});

test("skinning the listed vertices gives the same bits as skinning the whole mesh", () => {
  const rig = rigOf(1);
  const r = rnd(11);
  const nv = rig.mesh.positions.length / 3;
  for (let k = 0; k < 6; k++) {
    const pose = clonePose(startOf(rig));
    for (const a of pose.angles) a.x += between(r, -25, 25);
    const verts = Array.from({ length: 400 }, () => Math.floor(r() * nv));
    const all = fpSkin(rig, pose);
    const some = fpSkinAt(rig, pose, verts);
    for (const v of verts)
      for (let a = 0; a < 3; a++)
        assert.ok(Object.is(some[3 * v + a], all[3 * v + a]), `vertex ${v}`);
  }
});

test("the finger and thumb search on random hands and guards: short path and reference path agree bit for bit", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const r = rnd(seed * 101);
    const rig = rigOf([1, 1.1][seed % 2]);
    const guard = randomGuard(r);
    const g = testCarbine();
    const ps = partShape(guard, g.body);
    const place = placeGun(rig.gun, FP_COMPOSITIONS.long.ready!.place, "R");
    const run = () => {
      const pose = clonePose(startOf(rig));
      const out = graspFingers(rig, pose, place, ps, "L");
      return bits({ out, pose });
    };
    assert.equal(
      withReference(false, run),
      withReference(true, run),
      `seed ${seed}`,
    );
  }
});

test("the seat on random guards (arm solve and skin check): short path and reference path agree bit for bit", () => {
  for (let seed = 1; seed <= 3; seed++) {
    const r = rnd(seed * 977);
    const rig = rigOf(1);
    const guard = randomGuard(r);
    const ps = partShape(guard, testCarbine().body);
    const c = FP_COMPOSITIONS.long.ready!;
    const place = placeGun(rig.gun, c.place, "R");
    const t = c.support ?? c.firing;
    const aim = { elbow: t.elbow as V3, shoulder: t.shoulder as V3 };
    const run = () => {
      const pose = clonePose(startOf(rig));
      const out = graspPlace(rig, pose, place, ps, "L", aim as never, {
        search: false,
      });
      const fingers = graspFingers(rig, pose, place, ps, "L");
      return bits({ out, fingers, pose });
    };
    assert.equal(
      withReference(false, run),
      withReference(true, run),
      `seed ${seed}`,
    );
  }
});

/** The part's prism distance as it was written: a closure over edge objects, hypot per edge. */
function prismReference(ps: ReturnType<typeof partShape>) {
  const { part, side, up, axis, section } = ps;
  const n = section.length;
  const edges = section.map((a, i) => {
    const b = section[(i + 1) % n];
    const ex = b[0] - a[0],
      ey = b[1] - a[1];
    const L = Math.hypot(ex, ey);
    return { a, ex, ey, L, nx: ey / L, ny: -ex / L };
  });
  const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  return (q: V3): number => {
    const at = part.frame.at;
    const d: V3 = [q[0] - at[0], q[1] - at[1], q[2] - at[2]];
    const s = dot(d, side),
      u = dot(d, up),
      a = dot(d, axis);
    let inside = true,
      dOut = Infinity,
      dIn = -Infinity;
    for (const e of edges) {
      const k = (s - e.a[0]) * e.nx + (u - e.a[1]) * e.ny;
      if (k > 0) inside = false;
      dIn = Math.max(dIn, k);
      const t = Math.max(
        0,
        Math.min(1, ((s - e.a[0]) * e.ex + (u - e.a[1]) * e.ey) / (e.L * e.L)),
      );
      dOut = Math.min(
        dOut,
        Math.hypot(s - e.a[0] - t * e.ex, u - e.a[1] - t * e.ey),
      );
    }
    const d2 = inside ? dIn : dOut;
    const dz = Math.max(part.span[0] - a, a - part.span[1]);
    return dz <= 0 ? d2 : d2 <= 0 ? dz : Math.hypot(d2, dz);
  };
}

test("the prism distance as data gives the same bits as the closure over edges", () => {
  const body = testCarbine().body;
  for (let seed = 1; seed <= 8; seed++) {
    const r = rnd(seed * 31);
    const guard = randomGuard(r);
    // a stated section too: a regular polygon of random size, sides and turn
    const sides = 3 + Math.floor(r() * 9);
    const rad = between(r, 0.01, 0.03),
      turn = r() * 6.3;
    const stated = {
      ...guard,
      section: Array.from({ length: sides }, (_, i): [number, number] => [
        rad * Math.cos(turn + (i * 2 * Math.PI) / sides),
        rad * Math.sin(turn + (i * 2 * Math.PI) / sides),
      ]),
    };
    for (const part of [guard, stated]) {
      const ps = partShape(part, body);
      const ref = prismReference(ps);
      for (let k = 0; k < 4000; k++) {
        const q: V3 = [
          between(r, -0.06, 0.06),
          between(r, -0.06, 0.06),
          between(r, 0.1, 0.5),
        ];
        // some points on the surface's scale (near ties between edges)
        if (k % 4 === 0) for (let a = 0; a < 3; a++) q[a] *= 0.3;
        const got = ps.sdf(q),
          want = ref(q);
        assert.ok(
          Object.is(got, want),
          `seed ${seed} point ${q}: ${got} ${want}`,
        );
        assert.ok(Object.is(ps.sdf3!(q[0], q[1], q[2]), want));
      }
    }
  }
});

test("the hand capsules as data give the same bits as the distance to each segment", () => {
  const ps0 = partShape(randomGuard(rnd(5)), testCarbine().body);
  for (let seed = 1; seed <= 6; seed++) {
    const r = rnd(seed * 53);
    const caps = Array.from({ length: 4 + Math.floor(r() * 14) }, () => {
      const a: V3 = [
        between(r, -0.05, 0.05),
        between(r, -0.05, 0.05),
        between(r, 0.1, 0.3),
      ];
      const b: V3 = [
        a[0] + between(r, -0.03, 0.03),
        a[1] + between(r, -0.03, 0.03),
        a[2] + between(r, -0.03, 0.03),
      ];
      return { a, b, r: between(r, 0.005, 0.01) };
    });
    // the segment distance as it was written: hypot per capsule
    const ref = (q: V3) => {
      let m = Infinity;
      for (const c of caps) {
        const ab: V3 = [c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]];
        const ap: V3 = [q[0] - c.a[0], q[1] - c.a[1], q[2] - c.a[2]];
        const t = Math.max(
          0,
          Math.min(
            1,
            (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) /
              (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2]),
          ),
        );
        const d = Math.hypot(
          q[0] - (c.a[0] + ab[0] * t),
          q[1] - (c.a[1] + ab[1] * t),
          q[2] - (c.a[2] + ab[2] * t),
        );
        m = Math.min(m, d - c.r);
      }
      return m;
    };
    const ph = partWithHand(ps0, caps);
    for (let k = 0; k < 4000; k++) {
      const q: V3 = [
        between(r, -0.06, 0.06),
        between(r, -0.06, 0.06),
        between(r, 0.08, 0.32),
      ];
      assert.ok(Object.is(ph.handSdf(q), ref(q)), `seed ${seed} point ${q}`);
      assert.ok(
        Object.is(ph.sdf3!(q[0], q[1], q[2]), Math.min(ps0.sdf(q), ref(q))),
      );
    }
  }
});

test("the whole compose (arm solve, trigger finger, grip search): short path and reference path agree bit for bit", () => {
  const rig = rigOf(1.1);
  const run = () => bits(fpCompose(rig, FP_COMPOSITIONS.long.ready!).pose);
  assert.equal(withReference(false, run), withReference(true, run));
});

test("the object depth as data (cylinder, mesh tree on scalars) gives the same bits as the tuple form", () => {
  const body = testCarbine().body;
  const r = rnd(97);
  const objects: GripObject[] = [
    {
      kind: "cylinder",
      centre: [0.01, -0.02, 0.2],
      axis: [0.1, 0.2, 1],
      radius: 0.018,
      length: 0.12,
    },
    { kind: "mesh", ...body },
    { kind: "mesh", ...boxMesh([0, 0, 0.1], [0.03, 0.05, 0.08]) },
    {
      kind: "mesh",
      ...cylinderMesh([0, 0.01, 0.15], [0, 0.3, 1], 0.02, 0.1, 7),
    },
  ];
  for (const o of objects) {
    const want = objectDepthTuple(o),
      got = objectDepth(o),
      got3 = objectDepth3(depthData(o));
    for (let k = 0; k < 6000; k++) {
      const q: V3 = [
        between(r, -0.08, 0.08),
        between(r, -0.08, 0.08),
        between(r, -0.1, 0.6),
      ];
      // points near the surface (ties between faces) and far (outside the 0.2 m reach)
      if (k % 3 === 0) for (let a = 0; a < 3; a++) q[a] *= 0.25;
      if (k % 97 === 0) q[0] += 0.5;
      const w = want(q);
      assert.ok(Object.is(got(q), w), `${o.kind} point ${q}`);
      assert.ok(Object.is(got3(q[0], q[1], q[2]), w));
    }
  }
  // the union over the body's connected parts
  const uw = unionDepthTuple(body),
    ug = unionDepth(body),
    u3 = unionDepth3(unionData(body));
  for (let k = 0; k < 6000; k++) {
    const q: V3 = [
      between(r, -0.08, 0.08),
      between(r, -0.1, 0.08),
      between(r, -0.2, 0.7),
    ];
    const w = uw(q);
    assert.ok(Object.is(ug(q), w), `union point ${q}`);
    assert.ok(Object.is(u3(q[0], q[1], q[2]), w));
  }
});

test("the grip cost kernel: TypeScript, WASM and native give the same finger and thumb search, bit for bit", (t) => {
  const modes: [string, Kernels | null][] = [["js", null]];
  for (const m of ["wasm", "native"] as const) {
    const k = loadKernels(m);
    if (typeof k === "string") {
      if (process.env.AGENT_ART_KERNELS_REQUIRE === "1") assert.fail(k);
      t.diagnostic(`${m} skipped: ${k}`);
    } else modes.push([m, k]);
  }
  const rig = rigOf(1);
  const place = placeGun(rig.gun, FP_COMPOSITIONS.long.ready!.place, "R");
  for (let seed = 1; seed <= 4; seed++) {
    const r = rnd(seed * 307);
    const guard: GripPart = {
      ...randomGuard(r),
      ...(seed % 2
        ? {
            keepOut: [
              {
                min: [-0.03, -0.05, 0.22] as V3,
                max: [-0.01, -0.02, 0.26] as V3,
              },
            ],
          }
        : {}),
    };
    let ps = partShape(guard, testCarbine().body);
    // the other hand's capsules too (a part joined with a hand)
    if (seed > 2) {
      const caps = Array.from({ length: 6 }, () => {
        const a: V3 = [
          between(r, -0.05, 0.05),
          between(r, -0.06, 0.0),
          between(r, 0.15, 0.4),
        ];
        return {
          a,
          b: [a[0] + 0.02, a[1] - 0.01, a[2] + 0.03] as V3,
          r: 0.008,
        };
      });
      ps = partWithHand(ps, caps);
    }
    const out = modes.map(([m, k]) => {
      const was = useKernels(k);
      try {
        const pose = clonePose(startOf(rig));
        return [m, bits({ f: graspFingers(rig, pose, place, ps, "L"), pose })];
      } finally {
        useKernels(was);
      }
    });
    for (const [m, b] of out.slice(1))
      assert.equal(b, out[0][1], `seed ${seed}: ${m} against js`);
  }
});

test("the finger search with keep-out boxes as data: short path and reference path agree bit for bit", () => {
  for (let seed = 1; seed <= 3; seed++) {
    const r = rnd(seed * 211);
    const rig = rigOf(1);
    const guard: GripPart = {
      ...randomGuard(r),
      keepOut: Array.from({ length: 1 + (seed % 3) }, () => {
        const c: V3 = [
          between(r, -0.04, 0.04),
          between(r, -0.04, 0.0),
          between(r, 0.2, 0.35),
        ];
        const h = between(r, 0.005, 0.02);
        return {
          min: [c[0] - h, c[1] - h, c[2] - h] as V3,
          max: [c[0] + h, c[1] + h, c[2] + h] as V3,
        };
      }),
    };
    const ps = partShape(guard, testCarbine().body);
    const place = placeGun(rig.gun, FP_COMPOSITIONS.long.ready!.place, "R");
    const run = () => {
      const pose = clonePose(startOf(rig));
      const out = graspFingers(rig, pose, place, ps, "L");
      return bits({ out, pose });
    };
    assert.equal(
      withReference(false, run),
      withReference(true, run),
      `seed ${seed}`,
    );
  }
});
