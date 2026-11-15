// Sections stated once on a rails body: a preset section scaled into guide lines equals the same
// rails stated point by point; two sections blended between; one rail replaced by points.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import { presetHalf, ringOf } from "../../../src/core3d/soft/rails-sections.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";

type V2 = [number, number];
const Z = [-2.6, -2.4, -1.5, -0.6, 0.3, 1.2, 1.9, 2.4, 2.8];
const IN: V2[] = [
  [-2.6, 3.62],
  [-2.4, 3.47],
  [1.2, 3.47],
  [2.8, 3.62],
];
const OUT: V2[] = [
  [-2.6, 5.12],
  [0.3, 5.19],
  [1.9, 5.1],
  [2.8, 4.72],
];
const TOP: V2[] = [
  [-2.6, 0.27],
  [1.2, 0.28],
  [2.8, 0.05],
];
const BOT: V2[] = [
  [-2.6, -1.15],
  [0.3, -1.36],
  [2.8, -1.3],
];
const lerp = (t: V2[], z: number) => {
  if (z <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (z <= t[i][0])
      return (
        t[i - 1][1] +
        ((t[i][1] - t[i - 1][1]) * (z - t[i - 1][0])) / (t[i][0] - t[i - 1][0])
      );
  return t[t.length - 1][1];
};

/** Lines of the statement as a formatter writes it: anything up to 100 characters on one line. */
const lines = (o: unknown): number => {
  const fmt = (v: unknown, ind: string): string => {
    const flat = JSON.stringify(v);
    if (flat.length + ind.length <= 100 || typeof v !== "object" || !v)
      return flat;
    const inner = ind + "  ";
    if (Array.isArray(v))
      return `[\n${v.map((x) => inner + fmt(x, inner)).join(",\n")}\n${ind}]`;
    return `{\n${Object.entries(v)
      .map(
        ([k, x]) =>
          `${inner}"${k}": ${fmt(x, inner + " ".repeat(k.length + 4))}`,
      )
      .join(",\n")}\n${ind}}`;
  };
  return fmt(o, "").split("\n").length;
};

test("a pod by a preset section in under 15 lines equals the hand-stated table within 1 mm", () => {
  const short: RailsSpec = {
    mirror: false,
    rails: [],
    section: { preset: "flat_top_soft_shoulder", shoulder: 0.25, steps: 2 },
    guides: { inner: IN, outer: OUT, top: TOP, bottom: BOT },
    stations: Z,
  };
  assert.ok(lines(short) < 15, `${lines(short)} lines`);
  // the table as P3.2ab wrote it: each rail's fractions across the width and up the height
  const U: [string, number, number][] = [
    ["in_side", 0, 0.75],
    ["in_shoulder_2", 0.0167, 0.875],
    ["in_shoulder_1", 0.0625, 0.9665],
    ["in_hood_edge", 0.125, 1],
    ["top", 0.5, 1],
    ["out_hood_edge", 0.875, 1],
    ["out_shoulder_1", 0.9375, 0.9665],
    ["out_shoulder_2", 0.9833, 0.875],
    ["out_side", 1, 0.75],
    ["out_chine", 1, 0.1],
    ["out_bilge", 0.95, 0],
    ["keel", 0.5, 0],
    ["in_bilge", 0.05, 0],
    ["in_chine", 0, 0.1],
  ];
  const table: RailsSpec = {
    mirror: false,
    rails: U.map(([name, u, v]) => ({
      name,
      points: Z.map((z) => {
        const xi = lerp(IN, z);
        const yb = lerp(BOT, z);
        return [
          xi + u * (lerp(OUT, z) - xi),
          yb + v * (lerp(TOP, z) - yb),
          z,
        ] as Vec3;
      }),
    })),
    stations: Z,
  };
  const a = buildRails("pod", short);
  const b = buildRails("pod", table);
  assert.ok(a.mesh.check?.ok, a.mesh.check?.message ?? "");
  assert.deepEqual(a.rails.names, b.rails.names);
  let worst = 0;
  for (const n of a.rails.names)
    for (const z of Z) {
      const p = a.rails.at(n, z)!;
      const q = b.rails.at(n, z)!;
      worst = Math.max(
        worst,
        Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
      );
    }
  assert.ok(worst < 0.001, `worst ${worst} m`);
  assert.equal(a.mesh.triangles.length, b.mesh.triangles.length);
  const rep = a.report.join("\n");
  assert.match(
    rep,
    /section: flat_top_soft_shoulder; 14 rails scaled into the guides/,
  );
  assert.match(rep, /rails from the section: in_side, /);
  // the shoulder rails are soft folds
  assert.match(rep, /soft folds: in_side, in_shoulder_2/);
});

test("a ring section starts on its inner side at mid height", () => {
  const ring = ringOf(presetHalf({ preset: "box", chamfer: 0.1 }));
  assert.equal(ring[0].name, "in_side_bottom".replace("bottom", "top"));
  assert.equal(ring[ring.length - 1].name, "in_side_bottom");
});

const hullGuides = {
  half_width: [
    [-4, 0.6],
    [0, 1],
    [4, 0.5],
  ] as V2[],
  top: [
    [-4, 0.4],
    [4, 0.3],
  ] as V2[],
  bottom: [
    [-4, -0.3],
    [4, -0.2],
  ] as V2[],
};

test("two sections blended between: the same rails halfway at the middle, a missing rail runs together", () => {
  const b = buildRails("hull", {
    rails: [],
    sections: [
      { at: -4, preset: "box", chamfer: 0.1 },
      { at: 4, preset: "box", chamfer: 0.3 },
    ],
    guides: hullGuides,
    stations: [-4, -2, 0, 2, 4],
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  // at z 0 the chamfer is 0.2: top_edge at u 0.8 of the half width 1
  const p = b.rails.at("top_edge", 0)!;
  assert.ok(Math.abs(p[0] - 0.8) < 1e-9, `${p[0]}`);
  assert.match(
    b.report.join("\n"),
    /section: box at z -4, box at z 4 \(blended between\)/,
  );
  // box to crowned: the crown rail is missing at the box end and runs together with the top there
  const c = buildRails("hull", {
    rails: [],
    sections: [
      { at: -4, preset: "box", chamfer: 0.15 },
      { at: 4, preset: "crowned" },
    ],
    guides: hullGuides,
    stations: [-4, -2, 0, 2, 4],
  });
  assert.ok(c.mesh.check?.ok, c.mesh.check?.message ?? "");
  const t = c.rails.at("top", -4)!;
  const cr = c.rails.at("crown", -4)!;
  assert.ok(Math.hypot(t[0] - cr[0], t[1] - cr[1]) < 1e-9);
  assert.match(
    c.report.join("\n"),
    /merged into triangles where rails run together/,
  );
});

test("one section rail replaced by points, another given a with", () => {
  const b = buildRails("hull", {
    rails: [
      {
        name: "keel",
        points: [
          [0, -0.5, -4],
          [0, -0.25, 4],
        ],
      },
      { name: "top_edge", with: [{ rail: "top", from: 3, to: 4 }] },
    ],
    section: { preset: "box" },
    guides: hullGuides,
    stations: [-4, -2, 0, 2, 3, 4],
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const k = b.rails.at("keel", 0)!;
  assert.ok(Math.abs(k[1] + 0.375) < 1e-9, `${k[1]}`);
  const rep = b.report.join("\n");
  assert.match(rep, /stated by points instead: keel/);
  assert.match(rep, /section points with a stated "with": top_edge/);
  assert.throws(
    () =>
      buildRails("hull", {
        rails: [{ name: "nope", points: [[0, 0, 0]] }],
        section: { preset: "box" },
        guides: hullGuides,
      }),
    /rail "nope" is stated in "rails" but is not a rail of the section/,
  );
});

test("a section with auto stations", () => {
  const b = buildRails("hull", {
    rails: [],
    section: { preset: "teardrop" },
    guides: hullGuides,
    stations: { auto: true, max: 6 },
    ends: { front: "point" },
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.equal(b.rails.names.length, 7);
});

test("a rail of its own added after a section rail (a wing growing out of a flank)", () => {
  const b = buildRails("hull", {
    rails: [
      {
        name: "wing_top",
        after: "side_top",
        points: [
          [1, 0.1, -4],
          [1.2, 0.1, 4],
        ],
        with: [{ rail: "side_top", from: 3, to: 4 }],
      },
    ],
    section: { preset: "box" },
    guides: hullGuides,
    stations: [-4, -2, 0, 2, 3, 4],
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const n = b.rails.names;
  assert.equal(n[n.indexOf("side_top") + 1], "wing_top");
  assert.match(b.report.join("\n"), /added: wing_top after side_top/);
  assert.throws(
    () =>
      buildRails("hull", {
        rails: [{ name: "w", after: "nope", points: [[0, 0, 0]] }],
        section: { preset: "box" },
        guides: hullGuides,
      }),
    /rail "w" goes "after" "nope"/,
  );
});
