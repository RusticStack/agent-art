// Forms on a rails body without hand-made rails: a sunk channel, a raised step at an offset, a
// bulge (a hood) on a band, each by rails added inside the band only; a mouth that is a slot under
// a broad top rim with a lip; rails that cross named before meshing (a use run's deck channel); the
// craft's headline when bodies are left out of the join.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import { craftHeadline } from "../../../src/core3d/soft/craft.ts";
import {
  insetSidesLoop,
  lipLoop,
} from "../../../src/core3d/soft/rails-ends.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec, hullRail, SECTION } from "./railshull.ts";

const line = (r: string[], re: RegExp) => r.find((l) => re.test(l)) ?? "";
const num = (s: string, re: RegExp) => Number(re.exec(s)?.[1] ?? NaN);

/** The base hull's surface point at z between two of its rails at a fraction (the cell's line). */
function verts(m: { positions: Float64Array }): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < m.positions.length; i += 3)
    out.push([m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!]);
  return out;
}

test("channel between two rails: valid, its floor 0.04 m down and flat, no face under 10 deg away from its tips", () => {
  const base = buildRails("hull", hullSpec());
  const b = buildRails(
    "hull",
    hullSpec({
      forms: [
        {
          kind: "channel",
          name: "deck",
          between: ["shoulder", "crease"],
          from: -2,
          to: 2,
          width: 0.12,
          depth: 0.04,
          fade: 0.5,
        },
      ],
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  assert.equal(b.rails.names.length, SECTION.length + 4);
  const at = (r: string) => b.rails.at(r, 0)!;
  const e = at("deck_edge_in");
  const f = at("deck_floor_in");
  assert.ok(Math.abs(Math.hypot(e[0] - f[0], e[1] - f[1]) - 0.04) < 0.005);
  const o = at("deck_edge_out");
  assert.ok(Math.abs(Math.hypot(o[0] - e[0], o[1] - e[1]) - 0.12) < 0.01);
  // outside its fade the added rails run together with a band rail
  const s = b.rails.at("shoulder", -4)!;
  assert.deepEqual(b.rails.at("deck_floor_out", -4), s);
  const fl = line(b.report, /^form deck: \d+ triangles/);
  assert.match(fl, /least flat face away from them/);
  assert.ok(num(fl, /least flat face away from them ([\d.]+) deg/) >= 10, fl);
  assert.equal(num(fl, /deg, (\d+) faces under 10/), 0, fl);
  assert.ok(b.mesh.triangles.length > base.mesh.triangles.length);
  console.log(
    `channel: ${base.mesh.triangles.length / 3} -> ${b.mesh.triangles.length / 3} triangles; ${fl}`,
  );
});

test("step at an offset from a rail and a bulge on a band: valid, the step 0.03 m proud, the hood up 0.08 m", () => {
  const base = buildRails("hull", hullSpec());
  const b = buildRails(
    "hull",
    hullSpec({
      forms: [
        {
          kind: "step",
          rail: "crease",
          offset: 0.12,
          toward: "edge",
          from: -1,
          to: 2,
          width: 0.1,
          height: 0.03,
          fade: 0.5,
        },
        {
          kind: "bulge",
          name: "hood",
          between: ["top_centre", "shoulder"],
          from: -2,
          to: 1.5,
          rise: 0.08,
          fade: 0.8,
          across: "flat",
        },
      ],
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const e = b.rails.at("step1_edge_in", 0)!;
  const f = b.rails.at("step1_floor_in", 0)!;
  assert.ok(Math.abs(Math.hypot(e[0] - f[0], e[1] - f[1]) - 0.03) < 0.005);
  // the floor stands outward (proud): further from the body's middle than the edge
  assert.ok(Math.hypot(f[0], f[1]) > Math.hypot(e[0], e[1]));
  // the hood's middle rail at z 0: 0.08 m above the base cell (top_centre to shoulder)
  const h = b.rails.at("hood_2", 0)!;
  const a = base.rails.at("top_centre", 0)!;
  const c = base.rails.at("shoulder", 0)!;
  const ex = c[0] - a[0];
  const ey = c[1] - a[1];
  const L = Math.hypot(ex, ey);
  const rise = Math.abs(((h[0] - a[0]) * ey - (h[1] - a[1]) * ex) / L);
  assert.ok(Math.abs(rise - 0.08) < 0.01, `rise ${rise}`);
  for (const k of ["step1", "hood"]) {
    const l = line(b.report, new RegExp(`^form ${k}: \\d+ triangles`));
    assert.match(l, /least flat face away from them [\d.]+ deg/);
    console.log(l);
  }
});

test("rails that cross at a station are named before meshing: the two rails, the station, x", () => {
  // a use run's case: a channel's outer rail stated at a fixed x past the next rail out, where
  // the hull narrows toward its rear, and low (it passes under that rail's side)
  const spec = hullSpec();
  spec.rails.splice(2, 0, {
    name: "ch_out",
    points: [
      [0.75, 0.05, -4],
      [0.6, 0.4, 4],
    ],
  });
  assert.throws(
    () => buildRails("hull", spec),
    (e: Error) => {
      assert.match(
        e.message,
        /rails ch_out and crease cross at the stations? z -4[^:]*: at z -4 ch_out is at x 0\.75, y 0\.05 and crease at x 0\.544, y 0\.247; in section order ch_out comes before crease/,
      );
      assert.match(e.message, /"with": \[\{ "rail": "crease", "from": -4/);
      return true;
    },
  );
  // the same rail inside the crease everywhere builds
  spec.rails[2] = {
    name: "ch_out",
    points: [
      [0.5, 0.4, -4],
      [0.6, 0.4, 4],
    ],
  };
  assert.ok(buildRails("hull", spec).mesh.triangles.length > 0);
});

/** A pod ring: six rails round a box section at x 3 to 5, y -1 to 0.2, z -2 to 2. */
function pod(front: RailsSpec["ends"]): RailsSpec {
  const r = (name: string, x: number, y: number) => ({
    name,
    points: [
      [x, y, -2],
      [x, y, 2],
    ] as Vec3[],
  });
  return {
    mirror: false,
    rails: [
      r("in_top", 3, 0.2),
      r("top", 4, 0.2),
      r("out_top", 5, 0.2),
      r("out_bot", 5, -1),
      r("bot", 4, -1),
      r("in_bot", 3, -1),
    ],
    stations: [-2, 0, 2],
    ends: front,
  };
}

test("a mouth as a slot under a lip: per-side inset, the lip proud on the top", () => {
  const b = buildRails(
    "pod",
    pod({
      front: {
        kind: "flat",
        inset: { top: 0.4, bottom: 0.08, inner: 0.15, outer: 0.2 },
        lip: { proud: 0.06 },
        recess: 0.3,
      },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const V = verts(b.mesh);
  // the lip: the top of the end stands 0.06 m out; the bottom stays at z 2
  const zTop = Math.max(...V.filter((p) => p[1] > 0.19).map((p) => p[2]));
  assert.ok(Math.abs(zTop - 2.06) < 1e-6, `lip ${zTop}`);
  const bot = V.filter((p) => p[1] < -0.99);
  assert.ok(Math.abs(Math.max(...bot.map((p) => p[2])) - 2) < 1e-6);
  // the mouth's floor (0.3 m back): a slot 0.4 m under the top, 0.08 over the bottom
  const fl = V.filter((p) => Math.abs(p[2] - 1.7) < 1e-6);
  assert.ok(fl.length >= 4);
  const ys = fl.map((p) => p[1]);
  const xs = fl.map((p) => p[0]);
  assert.ok(
    Math.abs(Math.max(...ys) - (0.2 - 0.4)) < 1e-6,
    `top ${Math.max(...ys)}`,
  );
  assert.ok(Math.abs(Math.min(...ys) - (-1 + 0.08)) < 1e-6);
  assert.ok(
    Math.abs(Math.min(...xs) - 3.15) < 1e-6,
    `inner ${Math.min(...xs)}`,
  );
  assert.ok(Math.abs(Math.max(...xs) - 4.8) < 1e-6, `outer ${Math.max(...xs)}`);
  assert.match(b.report.join("\n"), /front lip 0\.06 m proud on its top/);
  // a lip without an inset is refused
  assert.throws(
    () =>
      buildRails("pod", pod({ front: { kind: "flat", lip: { proud: 0.05 } } })),
    /has a lip but no inset/,
  );
});

test("a lip where rails run together: the points that coincide move as one", () => {
  // the top edge holds two rails at one point (a form's rails run together at the end)
  const loop: Vec3[] = [
    [3, 0.2, 2],
    [4, 0.2, 2],
    [4, 0.2, 2],
    [5, 0.2, 2],
    [5, -1, 2],
    [3, -1, 2],
  ];
  const l = lipLoop(loop, ["top"], 0.05, [0, 0, 1]);
  assert.deepEqual(l[1], l[2]);
  assert.ok(Math.abs(l[1]![2] - 2.05) < 1e-9, `top middle ${l[1]![2]}`);
  assert.ok(Math.abs(l[4]![2] - 2) < 1e-9);
  // the same on a pod whose top rail is stated twice, with the lip: valid
  const spec = pod({
    front: {
      kind: "flat",
      inset: { top: 0.3, bottom: 0.08, sides: 0.15 },
      lip: { proud: 0.05 },
      recess: 0.3,
    },
  });
  spec.rails.splice(2, 0, { name: "top2", points: spec.rails[1]!.points });
  const b = buildRails("pod", spec);
  assert.ok(b.mesh.check?.ok, b.report[0]);
});

test("a per-side inset where two sides' edges are nearly parallel stays near its widths", () => {
  // a pod-like ring (front view) whose inner side bends by a few degrees between rails close
  // together: before, the corner solve threw such points far across the ring
  const loop: Vec3[] = (
    [
      [0, 0.76],
      [0.004, 0.8],
      [0.11, 0.86],
      [0.28, 0.98],
      [0.78, 0.98],
      [0.89, 0.84],
      [1, 0.56],
      [0.92, 0.2],
      [0.7, 0],
      [0.35, 0.09],
      [0.11, 0.26],
      [0, 0.55],
    ] as [number, number][]
  ).map(([x, y]) => [3 + 1.5 * x, -1 + 1.4 * y, 2] as Vec3);
  const w = { top: 0.3, bottom: 0.08, inner: 0.1, outer: 0.1 };
  const r = insetSidesLoop(loop, w, [0, 0, 1]);
  for (let i = 0; i < loop.length; i++) {
    const d = Math.hypot(r[i]![0] - loop[i]![0], r[i]![1] - loop[i]![1]);
    assert.ok(d <= 3 * 0.3 + 1e-9, `point ${i} moved ${d}`);
    assert.ok(Math.abs(r[i]![2] - 2) < 1e-9);
  }
});

test("the craft's headline says first when bodies are left out and what the numbers cover", () => {
  const h = craftHeadline({
    op: "craft",
    bodies: ["hull", "pod", "canopy"],
    mirrored: 1,
    valid: 1,
    joined: true,
    meshOk: true,
    meshMessage: "",
    triangles: 254,
    leftOut: ["hull", "pod"],
    joinFailed: false,
  });
  assert.match(
    h,
    /^craft craft: 2 of 3 bodies LEFT OUT of the join \(hull, pod\): the triangles, validity and every outline number below are of canopy only/,
  );
  const ok = craftHeadline({
    op: "craft",
    bodies: ["hull"],
    mirrored: 0,
    valid: 1,
    joined: true,
    meshOk: true,
    meshMessage: "",
    triangles: 10,
    leftOut: [],
    joinFailed: false,
  });
  assert.equal(
    ok,
    "craft craft: 1 bodies (0 mirrored), 1 valid; joined: one closed, valid piece, 10 triangles",
  );
});

void hullRail;
