// Refusals that name the real cause: a section that folds because one side lies nearly on another
// names that rail, the side and the gap (not the two rails where the fold shows); a form whose fade
// station lies inside an end's mouth is refused with the z to end it at; a bulge with a negative rise is a
// soft dip with the bulge's profile (deepest at its middle), a trench only when "along" says flat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec } from "./railshull.ts";

/** A thin swept plate as a ring [in_top, out_top, out_bot, in_bot]: rows [z, x, y per rail]. */
const plate = (rows: number[][]): RailsSpec => ({
  mirror: false,
  rails: ["n_in_top", "n_out_top", "n_out_bot", "n_in_bot"].map((name, i) => ({
    name,
    points: rows.map((r) => [r[1 + 2 * i], r[2 + 2 * i], r[0]] as Vec3),
  })),
  stations: rows.map((r) => r[0]),
});

test("a fold caused by one side laid nearly on another names that pair and the gap, not the two rails where the fold shows", () => {
  // the outer edge comes back to 0.95 / 0.91 at the tail while the inner side stays at 0.9
  const rows = [
    [-4.36, 0.9, 0.44, 1.3, 0.44, 1.26, 0.26, 0.9, 0.24],
    [-5.04, 0.9, 0.44, 2.23, 0.44, 2.19, 0.26, 0.9, 0.24],
    [-7, 0.9, 0.44, 1.45, 0.44, 1.41, 0.26, 0.9, 0.24],
    [-7.66, 0.9, 0.44, 0.95, 0.44, 0.91, 0.26, 0.9, 0.24],
  ];
  assert.throws(
    () => buildRails("fin", plate(rows)),
    (e: Error & { retry?: string; place?: string }) => {
      assert.match(
        e.message,
        /at the station z -7.66 the section turns back \d+ deg at n_in_bot \(from n_out_bot to n_in_top\); the pair too close is n_out_bot and the side n_in_bot to n_in_top: n_out_bot lies only 0.01 m from it/,
      );
      assert.doesNotMatch(e.message, /n_in_bot and n_in_top cross/);
      assert.match(
        e.retry ?? "",
        /keep n_out_bot at least 0.05 m off the side n_in_bot to n_in_top at z -7.66 \(now 0.01 m\)/,
      );
      return true;
    },
  );
  // kept clear of the inner side, it builds
  const ok = rows.map((r) =>
    r[0] === -7.66 ? [-7.66, 0.9, 0.44, 1.0, 0.44, 0.98, 0.26, 0.9, 0.24] : r,
  );
  assert.ok(buildRails("fin", plate(ok)).mesh.check?.ok);
});

const line = (x: number, y: number): Vec3[] =>
  [-2, 2].map((z) => [x, y, z] as Vec3);
const box = (extra: Partial<RailsSpec>): RailsSpec => ({
  rails: [
    { name: "top_centre", points: line(0, 0.5) },
    { name: "corner_top", points: line(1, 0.5) },
    { name: "corner_bot", points: line(1, -0.5) },
    { name: "keel", points: line(0, -0.5) },
  ],
  stations: [-2, -1, 0, 1, 2],
  ...extra,
});

test("a form whose fade station lies inside an end's mouth is refused with the z to end it at", () => {
  const spec = (to: number) =>
    box({
      ends: { front: { kind: "flat", inset: 0.1, recess: 0.6 } },
      forms: [
        {
          kind: "step",
          name: "st",
          rail: "corner_top",
          offset: 0.2,
          toward: "top_centre",
          from: -1,
          to,
          fade: 0.3,
        },
      ],
    });
  assert.throws(
    () => buildRails("b", spec(1.2)),
    (e: Error & { retry?: string }) => {
      assert.match(
        e.message,
        /form st has a station at z 1.5, inside the front mouth \(its floor reaches z 1.4, the end is at z 2\)/,
      );
      assert.match(
        e.retry ?? "",
        /"to": 1.05 \(its fade of 0.3 m then ends at z 1.35\)/,
      );
      return true;
    },
  );
  const b = buildRails("b", spec(1.05));
  assert.ok(b.mesh.check?.ok, b.report[0]);
});

test("a bulge with a negative rise is a soft dip with the bulge's profile; along flat makes the trench", () => {
  const depth = (b: ReturnType<typeof buildRails>, z: number) => {
    const a = b.rails.at("shoulder", z)!;
    const c = b.rails.at("crease", z)!;
    const p = b.rails.at("d_2", z)!;
    const dx = c[0] - a[0];
    const dy = c[1] - a[1];
    return (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / Math.hypot(dx, dy);
  };
  const form = (rise: number, along?: "flat") =>
    buildRails(
      "hull",
      hullSpec({
        forms: [
          {
            kind: "bulge",
            name: "d",
            between: ["shoulder", "crease"],
            from: -1.5,
            to: 1.5,
            rise,
            ...(along ? { along } : {}),
          },
        ],
      }),
    );
  const dip = form(-0.05);
  assert.ok(dip.mesh.check?.ok, dip.report[0]);
  assert.match(
    dip.report.join("\n"),
    /form d: a dip 0.05 m deep \(across round, along round: a soft dip, deepest at its middle/,
  );
  // deepest at the middle, shallower toward its ends, nothing at them
  const mid = depth(dip, 0);
  assert.ok(Math.abs(mid + 0.05) < 0.008, `middle ${mid}`);
  const d1 = depth(dip, -1);
  const d05 = depth(dip, -0.5);
  assert.ok(d1 < 0 && d1 > d05 + 0.01 && d05 > mid, `${d1} ${d05} ${mid}`);
  assert.ok(Math.abs(depth(dip, -1.5)) < 1e-9);
  // the same profile as a rise of 0.05 along round, mirrored
  const up = buildRails(
    "hull",
    hullSpec({
      forms: [
        {
          kind: "bulge",
          name: "d",
          between: ["shoulder", "crease"],
          from: -1.5,
          to: 1.5,
          rise: 0.05,
          along: "round",
        },
      ],
    }),
  );
  for (const z of dip.rails.stations)
    assert.ok(Math.abs(depth(dip, z) + depth(up, z)) < 0.004, `z ${z}`);
  // stated flat: the trench, one depth from -1.5 to 1.5
  const trench = form(-0.05, "flat");
  assert.ok(Math.abs(depth(trench, -1.5) - depth(trench, 0)) < 0.004);
});
