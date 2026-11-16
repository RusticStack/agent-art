// Zones on bodies whose width steps: a zone with a chamfer or round edge on a swell with hard
// steps, a zone that crosses a step as one statement, a narrow region against its edge. Generated
// plates only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();

const loop = (pts: [number, number][]): LoopSpec =>
  ({
    start: pts[0],
    segments: pts.slice(1).map((p) => ({ to: p })),
    close: true,
  }) as LoopSpec;
const box = (u0: number, v0: number, u1: number, v1: number) =>
  loop([
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ]);
// left plane: u along -z, v along +y, the normal along +x
const PLATE = box(0, -0.04, 0.12, 0.04);
const make = (spec: Partial<ProfileSpec>) =>
  buildProfile(cad, "p", {
    outline: PLATE,
    width: 0.05,
    ...spec,
  } as ProfileSpec);

/** The part's x extent inside a thin slab at world z (u = -z) and y in [y0, y1]. */
function across(p: Part, z: number, y0: number, y1: number): [number, number] {
  const t = 2e-6;
  const b = Part.extrude(cad, {
    id: "slab",
    section: {
      ...box(-1, y0, 1, y1),
      frame: { origin: [0, 0, z - t], xDir: [1, 0, 0], normal: [0, 0, 1] },
    } as never,
    distance: 2 * t,
  });
  const c = p.copy();
  c.intersect(b);
  const r = cad.bounds(c.shape, true);
  c.dispose();
  return [r.min[0], r.max[0]];
}
const near = (a: number, b: number, tol = 1e-4) =>
  assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`);

// a section that steps up the side view: lip 46, lower side 43, upper band 48, a bevel to 21 mm
const STEPPED_V = {
  axis: "v",
  blend: "linear",
  stations: [
    { at: -0.04, width: 0.046 },
    { at: -0.03, width: 0.046 },
    { at: -0.03, width: 0.043 },
    { at: 0.005, width: 0.043 },
    { at: 0.005, width: 0.048 },
    { at: 0.012, width: 0.048 },
    { at: 0.035, width: 0.021 },
    { at: 0.04, width: 0.021 },
  ],
};
// a frame round a window: a 12-point loop from the upper band down over the lower side
const FRAME = loop([
  [0.03, 0.008],
  [0.07, 0.008],
  [0.077, 0.006],
  [0.08, 0.003],
  [0.082, -0.004],
  [0.081, -0.028],
  [0.035, -0.028],
  [0.029, -0.026],
  [0.026, -0.022],
  [0.024, -0.016],
  [0.024, -0.001],
  [0.026, 0.007],
]);

test("a zone with a chamfer or round edge on a swell with hard steps builds, the edge round the whole region", () => {
  for (const edge of [
    { chamfer: [0.0009, 0.0007] },
    { round: 0.0008 },
  ] as const) {
    const p = make({
      swell: STEPPED_V as never,
      panel: { region: FRAME, raise: 0.0012, edge } as never,
    });
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1, JSON.stringify(edge));
    // the zone stands 1.2 mm proud of each band it covers
    const [a0, a1] = across(p, -0.05, -0.02, -0.01);
    near(a1 - a0, 0.043 + 2 * 0.0012);
    const [b0, b1] = across(p, -0.05, 0.006, 0.007);
    near(b1 - b0, 0.048 + 2 * 0.0012);
    const names = p.names().map((n) => n.replace(/#\d+$/, ""));
    for (const f of ["p:panel_top", "p:panel_wall", "p:panel_edge"])
      assert.ok(names.includes(f), f);
    p.dispose();
  }
});

test("a zone crossing a hard step is one statement: sunk below a line along the whole stepped body", () => {
  const p = make({
    swell: {
      blend: "linear",
      stations: [
        { at: 0, width: 0.026 },
        { at: 0.06, width: 0.026 },
        { at: 0.06, width: 0.018 },
        { at: 0.12, width: 0.018 },
      ],
    } as never,
    panel: [
      {
        region: {
          below: [
            [0, -0.03],
            [0.12, -0.03],
          ],
        },
        depth: 0.002,
        edge: { chamfer: [0.0012, 0.001] },
      },
      {
        region: box(0.04, -0.01, 0.09, 0.01),
        raise: 0.0015,
        edge: { round: 0.001 },
      },
    ] as never,
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  // each side of the step: the floor 2 mm under its own face, the raised zone 1.5 mm over it
  const [a0, a1] = across(p, -0.03, -0.039, -0.035);
  near(a1 - a0, 0.026 - 0.004);
  const [b0, b1] = across(p, -0.1, -0.039, -0.035);
  near(b1 - b0, 0.018 - 0.004);
  const [c0, c1] = across(p, -0.05, -0.005, 0.005);
  near(c1 - c0, 0.026 + 0.003);
  const [d0, d1] = across(p, -0.08, -0.005, 0.005);
  near(d1 - d0, 0.018 + 0.003);
  p.dispose();
});

test("a zone over a small smooth step with a centre (once refused) builds", () => {
  const p = buildProfile(cad, "p", {
    outline: loop([
      [0, -0.02],
      [0.2, -0.02],
      [0.2, 0.02],
      [0, 0.02],
    ]),
    width: 0.03,
    swell: {
      axis: "v",
      blend: "smooth",
      stations: [
        { at: -0.02, width: 0.023838 },
        { at: 0.000352, width: 0.023135 },
        { at: 0.000352, width: 0.022996, centre: 0.001 },
        { at: 0.02, width: 0.022996 },
      ],
    },
    panel: {
      region: loop([
        [0.04655, -0.008247],
        [0.162734, -0.012],
        [0.17, 0.001265],
        [0.15, 0.012],
        [0.03655, 0.01],
      ]),
      raise: 0.0015948,
      edge: { chamfer: [0.0012758, 0.0011163] },
    },
  } as never);
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  assert.ok(
    refLines(p).some((l) => /raised 0\.00159 m, edge chamfer/.test(l)),
    refLines(p).join("\n"),
  );
  p.dispose();
});

test("a region narrower than twice its edge builds: the edges meet in a ridge", () => {
  const p = make({
    swell: STEPPED_V as never,
    panel: {
      region: box(0.03, -0.004, 0.09, -0.0035),
      raise: 0.0012,
      edge: { chamfer: [0.0009, 0.0007] },
    } as never,
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  p.dispose();
});

test("a hard step inside a bordered body is a true step: full widths a hair either side, a step face", () => {
  for (const sw of [
    {
      blend: "linear",
      stations: [
        { at: 0, width: 0.03 },
        { at: 0.06, width: 0.03 },
        { at: 0.06, width: 0.022 },
        { at: 0.12, width: 0.022 },
      ],
    },
    STEPPED_V,
  ]) {
    const p = make({
      swell: sw as never,
      border: { width: 0.003, drop: 0.001 },
    });
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1);
    if (sw === STEPPED_V) {
      // 5 micrometres either side of the step at v 0.005 (a ramp is 20 micrometres long)
      const [a0, a1] = across(p, -0.06, 0.005 - 6e-6, 0.005 - 5e-6);
      const [b0, b1] = across(p, -0.06, 0.005 + 5e-6, 0.005 + 6e-6);
      near(a1 - a0, 0.043, 2e-5);
      near(b1 - b0, 0.048, 2e-5);
    } else {
      const [a0, a1] = across(p, -0.06 + 5e-6, -0.01, 0.01);
      const [b0, b1] = across(p, -0.06 - 5e-6, -0.01, 0.01);
      near(a1 - a0, 0.03, 2e-5);
      near(b1 - b0, 0.022, 2e-5);
    }
    assert.ok(
      p.names().some((n) => /^p:swell\.step\d/.test(n)),
      p.names().join(" "),
    );
    assert.ok(
      refLines(p).some((l) => /is a true step/.test(l)),
      refLines(p).join("\n"),
    );
    p.dispose();
  }
});

test("a swell along a stated direction (35 degrees, or two points): widths by stations along it, with a border and a zone", () => {
  // a shoe slanted 35 degrees: its long sides run along the direction
  const t = (35 * Math.PI) / 180;
  const d: [number, number] = [Math.cos(t), Math.sin(t)];
  const n: [number, number] = [-d[1], d[0]];
  const at = (s: number, h: number): [number, number] => [
    0.01 + d[0] * s + n[0] * h,
    -0.02 + d[1] * s + n[1] * h,
  ];
  const SHOE = loop([
    at(0, -0.006),
    at(0.07, -0.006),
    at(0.07, 0.006),
    at(0, 0.006),
  ]);
  const stations = [
    { at: 0.0, width: 0.039 },
    { at: 0.035, width: 0.039 },
    { at: 0.035, width: 0.033 },
    { at: 0.07, width: 0.033 },
  ];
  for (const axis of [
    { angle: 35, from: [0.01, -0.02] },
    { from: [0.01, -0.02], to: at(0.07, 0) },
  ])
    for (const extra of [
      {},
      { border: { width: 0.002, drop: 0.001 } },
      {
        panel: {
          region: { below: [at(-0.01, 0.001), at(0.08, 0.001)] },
          depth: 0.0015,
          edge: { chamfer: [0.001, 0.001] },
        },
      },
    ]) {
      const p = buildProfile(cad, "p", {
        outline: SHOE,
        width: 0.039,
        swell: { stations, blend: "linear", axis },
        ...extra,
      } as never);
      const m = p.measure();
      assert.ok(m.closed && m.solids === 1, JSON.stringify(extra));
      // across at a point 10 mm and 60 mm along the shoe (world z = -u), under the zone's line
      const w = (s: number) => {
        const q = at(s, -0.003);
        const [a0, a1] = across(p, -q[0], q[1] - 1e-4, q[1] + 1e-4);
        return a1 - a0;
      };
      near(w(0.01), "panel" in extra ? 0.039 - 0.003 : 0.039, 3e-4);
      near(w(0.06), "panel" in extra ? 0.033 - 0.003 : 0.033, 3e-4);
      p.dispose();
    }
});
