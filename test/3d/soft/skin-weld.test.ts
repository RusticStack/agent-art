// Skins from single lifted points (corners_from), and joins that say where a body floats and
// weld it into its neighbour (into, weld), on the generated craft's boxes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { joinBodies } from "../../../src/core3d/soft/join.ts";

type V3 = [number, number, number];

/** Box corners as named lifted points (left side only for a centred box). */
function corners(name: string, lo: V3, hi: V3): Record<string, V3> {
  const out: Record<string, V3> = {};
  for (const [zn, z] of [
    ["rear", lo[2]],
    ["front", hi[2]],
  ] as const) {
    out[`${name}_${zn}_top_out`] = [hi[0], hi[1], z];
    out[`${name}_${zn}_low_out`] = [hi[0], lo[1], z];
    out[`${name}_${zn}_top_in`] = [lo[0], hi[1], z];
    out[`${name}_${zn}_low_in`] = [lo[0], lo[1], z];
  }
  return out;
}

function offBox(b: ReturnType<typeof buildSkin>, lo: V3, hi: V3): number {
  const P = b.mesh.positions;
  let worst = 0;
  for (let i = 0; i < P.length; i += 3) {
    const p = [P[i], P[i + 1], P[i + 2]];
    const out = [0, 1, 2].map((k) => Math.max(lo[k] - p[k], 0, p[k] - hi[k]));
    worst = Math.max(worst, Math.hypot(out[0], out[1], out[2]));
  }
  return worst;
}

test("a pod off the centre plane from its eight lifted corners alone (corners_from, not mirrored)", () => {
  const lo: V3 = [1.3, -0.35, -2.4];
  const hi: V3 = [1.9, 0.15, 0.6];
  const points = corners("pod", lo, hi);
  const b = buildSkin("pod", {
    corners_from: Object.keys(points),
    points,
    mirror: false,
    sections: [],
  } as unknown as SkinSpec);
  assert.equal(b.mesh.check?.ok, true);
  const v = 0.6 * 0.5 * 3;
  const vol = Number(/volume ([\d.]+) m3/.exec(b.report.join(" "))?.[1]);
  assert.ok(Math.abs(vol - v) < 0.01 * v, `volume ${vol} vs ${v}`);
  assert.ok(offBox(b, lo, hi) < 1e-6);
});

test("a canopy through its ridge line with its waist from single points near the stations", () => {
  const b = buildSkin("canopy", {
    through: ["ridge"],
    lines: {
      ridge: [
        [0, 0.6, 0.4],
        [0, 0.6, 1.6],
      ],
    },
    corners_from: ["waist_rear", "waist_front", "foot_rear", "foot_front"],
    points: {
      waist_rear: [0.3, 0.5, 0.42],
      waist_front: [0.3, 0.5, 1.6],
      foot_rear: [0.3, 0.25, 0.4],
      foot_front: [0.3, 0.25, 1.58],
    },
    under: "flat",
    stations: [0.4, 1.6],
    sections: [],
  } as unknown as SkinSpec);
  assert.equal(b.mesh.check?.ok, true);
  assert.ok(
    b.report.some((l) =>
      /waist_rear_l \(point ahead of this station by 0\.020 m/.test(l),
    ),
    b.report.join("\n"),
  );
  assert.ok(offBox(b, [-0.3, 0.25, 0.4], [0.3, 0.6, 1.6]) < 0.03);
});

test("a floating pod: the join says which body, how far and where; welded into its neighbour it joins", async () => {
  const k = await MeshKernel.load();
  const hull = buildSkin("hull", {
    sections: [
      { at: 0, shape: "rect", w: 1.2, h: 0.55 },
      { at: 5, shape: "rect", w: 1.2, h: 0.55 },
    ],
    spine: { start: [0, -0.025, -3], dir: [0, 0, 1], length: 5 },
  } as unknown as SkinSpec);
  const points = corners("pod", [1.0, -0.35, -2.4], [1.6, 0.15, 0.6]);
  const pod = buildSkin("pod", {
    corners_from: Object.keys(points),
    points,
    mirror: false,
    sections: [],
  } as unknown as SkinSpec);
  assert.throws(
    () =>
      joinBodies(k, "craft", [
        { name: "hull", body: hull },
        { name: "pod", body: pod, mirror: true },
      ]),
    (e: Error) => {
      assert.match(
        e.message,
        /pod(\.m)? does not reach any other body; nearest is hull, 0\.4\d* m away/,
      );
      assert.match(e.message, /into: "hull"/);
      return true;
    },
  );
  const j = joinBodies(k, "craft", [
    { name: "hull", body: hull },
    { name: "pod", body: pod, mirror: true, into: "hull", weld: 0.05 },
  ]);
  assert.equal(j.mesh.check?.ok, true, String(j.mesh.check?.message));
  assert.ok(
    j.report.some((l) => /welds: pod into hull: gap 0\.4\d* m/.test(l)),
    j.report.join("\n"),
  );
});
