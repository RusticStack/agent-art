// Lobes on a rails body's end: the end ring wraps one, two or three circles (cowls round nozzles),
// with a valley where two meet, the last stations blended into it, a mouth of its own in each lobe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import type { EndLobe } from "../../../src/core3d/soft/rails-lobes.ts";

/** A box ring 1.6 m wide and 1.2 m tall from z -2 to 2, the rear end flat. */
const ring = (
  lobes: EndLobe[],
  extra: Record<string, unknown> = {},
): RailsSpec => {
  const ln = (x: number, y: number): Vec3[] =>
    [-2, 2].map((z) => [x, y, z] as Vec3);
  return {
    mirror: false,
    rails: [
      { name: "in_mid", points: ln(0, 0) },
      { name: "in_top", points: ln(0, 0.4) },
      { name: "out_top", points: ln(1.6, 0.4) },
      { name: "out_mid", points: ln(1.6, -0.2) },
      { name: "out_bot", points: ln(1.6, -0.8) },
      { name: "in_bot", points: ln(0, -0.8) },
    ],
    stations: [-2, -1.6, -1.2, -0.6, 0, 2],
    ends: {
      rear: { kind: "flat", lobes, lobe_blend: 0.8, ...extra } as never,
    },
  };
};

/** The rear end ring (the first ring) as x, y points. */
const rearRing = (b: ReturnType<typeof buildRails>) =>
  b.rails.names.map((n) => b.rails.at(n, -2)!);

const onCircle = (p: Vec3, l: EndLobe) =>
  Math.abs(Math.hypot(p[0] - l.centre[0], p[1] - l.centre[1]) - l.radius);

test("one, two and three lobes: the end ring wraps each circle, valid, one piece; the last stations blend into it", () => {
  const sets: EndLobe[][] = [
    [{ centre: [0.8, 0.1], radius: 0.45 }],
    [
      { centre: [0.45, 0.1], radius: 0.4 },
      { centre: [1.15, 0.1], radius: 0.4 },
    ],
    [
      { centre: [0.3, 0.15], radius: 0.32 },
      { centre: [0.8, 0.15], radius: 0.32 },
      { centre: [1.3, 0.15], radius: 0.32 },
    ],
  ];
  for (const lobes of sets) {
    const b = buildRails("pod", ring(lobes));
    assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
    assert.equal(b.mesh.check?.pieces, 1);
    const rep = b.report.join("\n");
    assert.match(
      rep,
      new RegExp(
        // P3.3o: the blend's rows added between the stated stations
        `rear wraps ${lobes.length} lobes?.*stations blended into it over 0.8 m: z -2, (-[\\d.]+, )*-1\\.6`,
      ),
    );
    // the ring's top points lie on a lobe's circle (above every centre: the cowls' tops)
    const R = rearRing(b);
    const tops = R.filter(
      (p) =>
        p[1] > 0.2 &&
        lobes.some((l) => Math.abs(p[0] - l.centre[0]) < 0.95 * l.radius),
    );
    assert.ok(tops.length >= 3 * lobes.length, `${tops.length} top points`);
    for (const p of tops)
      assert.ok(
        Math.min(...lobes.map((l) => onCircle(p, l))) < 1e-6,
        `[${p}] on a circle`,
      );
    // each lobe's top reaches its circle's top (within a rail spacing's sag)
    for (const l of lobes) {
      const near = R.filter((p) => Math.abs(p[0] - l.centre[0]) < 0.1);
      const hi = Math.max(...near.map((p) => p[1]));
      assert.ok(hi > l.centre[1] + 0.9 * l.radius, `lobe top ${hi}`);
    }
    // a valley between neighbours: the ring dips between two lobe tops
    for (let k = 0; k + 1 < lobes.length; k++) {
      const mid = (lobes[k].centre[0] + lobes[k + 1].centre[0]) / 2;
      const atMid = R.filter((p) => p[1] > 0 && Math.abs(p[0] - mid) < 0.02);
      assert.ok(atMid.length >= 1, "a ring point at the valley");
      assert.ok(
        Math.max(...atMid.map((p) => p[1])) <
          lobes[k].centre[1] + 0.9 * lobes[k].radius,
        "the valley is lower than the lobes' tops",
      );
    }
    // the station 0.4 m in moved part of the way, the one 0.8 m in not at all
    const l0 = lobes[0];
    const name = b.rails.names.reduce((a, n) => {
      const p = b.rails.at(n, -2)!;
      const q = b.rails.at(a, -2)!;
      return Math.abs(p[0] - l0.centre[0]) + Math.abs(p[1] - 1) <
        Math.abs(q[0] - l0.centre[0]) + Math.abs(q[1] - 1)
        ? n
        : a;
    });
    const top04 = b.rails.at(name, -1.6)!;
    const top08 = b.rails.at(name, -1.2)!;
    assert.ok(Math.abs(top08[1] - 0.4) < 1e-9, `${name} [${top08}]`);
    assert.ok(Math.abs(top04[1] - 0.4) > 1e-3, `${name} [${top04}]`);
  }
});

test("lobes with mouths of their own: a round hole per lobe in the end face, painted as the lobe part; valid", () => {
  const lobes: EndLobe[] = [
    { centre: [0.45, 0.0], radius: 0.38, depth: 0.2 },
    { centre: [1.15, 0.0], radius: 0.38, depth: 0.2, inset: 0.08 },
  ];
  const spec = ring(lobes);
  spec.paint = [{ material: "dark", end: "rear", part: "lobe" }];
  const b = buildRails("pod", spec);
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.equal(b.mesh.check?.pieces, 1);
  assert.match(
    b.report.join("\n"),
    /rear lobe mouths: 2 round holes in the end face/,
  );
  const dark = b.mesh.regions.filter((r) => r.name.endsWith("~dark"));
  assert.equal(dark.length, 1);
  // the floor of each mouth lies 0.2 m in from the end face (z -2 + 0.2)
  let floor = 0;
  for (let i = 0; i < b.mesh.positions.length; i += 3)
    if (Math.abs(b.mesh.positions[i + 2] + 1.8) < 1e-6) floor++;
  assert.ok(floor >= 2 * 20, `${floor} floor points`);
  // a mouth and an end inset together are refused
  assert.throws(
    () => buildRails("pod", ring(lobes, { inset: 0.1, recess: 0.1 })),
    /both an inset \(one mouth\) and lobes with mouths/,
  );
  // two mouths that run into each other: the face is closed and the warning says by how much
  const close = buildRails(
    "pod",
    ring([
      { centre: [0.5, 0.0], radius: 0.38, depth: 0.2, inset: 0.02 },
      { centre: [1.1, 0.0], radius: 0.38, depth: 0.2, inset: 0.02 },
    ]),
  );
  assert.ok(close.mesh.check?.ok, close.mesh.check?.message ?? "");
  assert.match(
    close.report.join("\n"),
    /mouths 1 and 2 overlap by 0.12 m \(their centres 0.6 m apart, radii 0.36 and 0.36 m\): a larger "inset" on them parts them/,
  );
});
