// Plates shaped across: the width (and the middle) by stations along u or v with hard steps,
// with a border and openings; zones of the side view raised or sunk with a stated edge. Old
// statements keep building as before (other tests); these check the new forms on generated shapes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import { buildProfile, stepBlendAt } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();

const box = (u0: number, v0: number, u1: number, v1: number): LoopSpec =>
  ({
    start: [u0, v0],
    segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
    close: true,
  }) as LoopSpec;
// left plane: u along -z, v along +y, the normal along +x
const PLATE = box(0, -0.02, 0.12, 0.02);
const make = (spec: Partial<ProfileSpec>, id = "p") =>
  buildProfile(cad, id, {
    outline: PLATE,
    width: 0.03,
    ...spec,
  } as ProfileSpec);

/** The part's x extent inside a thin slab at world z (u = -z) and y in [y0, y1]. */
function across(p: Part, z: number, y0 = -1, y1 = 1): [number, number] {
  const t = 2e-6;
  const b = Part.extrude(cad, {
    id: "slab",
    section: {
      start: [-1, y0],
      segments: [{ to: [1, y0] }, { to: [1, y1] }, { to: [-1, y1] }],
      close: true,
      frame: {
        origin: [0, 0, z - t],
        xDir: [1, 0, 0],
        normal: [0, 0, 1],
      },
    } as never,
    distance: 2 * t,
  });
  const c = p.copy();
  c.intersect(b);
  const r = cad.bounds(c.shape, true);
  c.dispose();
  return [r.min[0], r.max[0]];
}

const near = (a: number, b: number, tol = 2e-4) =>
  assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`);

const STEPPED = [
  { at: 0.02, width: 0.03 },
  { at: 0.06, width: 0.02 },
  { at: 0.06, width: 0.026 },
  { at: 0.1, width: 0.018 },
];

test("stepBlendAt: a step where two stations share a place, each run blended on its own", () => {
  const st = STEPPED.map((s) => ({ at: s.at, v: s.width }));
  near(stepBlendAt(st, 0.0599, "linear", [0.06]), 0.020025, 1e-9);
  near(stepBlendAt(st, 0.06, "linear", [0.06]), 0.026, 1e-12);
  near(stepBlendAt(st, 0.08, "linear", [0.06]), 0.022, 1e-12);
  near(stepBlendAt(st, 0.04, "smooth", [0.06]), 0.025, 1e-12);
});

test("swell with a hard step: one body, the width each side of the step, a named step face", () => {
  for (const blend of ["smooth", "linear"] as const) {
    const p = make({ swell: { stations: STEPPED, blend } });
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1, blend);
    const [a0, a1] = across(p, -0.059);
    const [b0, b1] = across(p, -0.061);
    near(a1 - a0, blend === "linear" ? 0.02015 : 0.02, 3e-4);
    near(b1 - b0, blend === "linear" ? 0.02585 : 0.026, 3e-4);
    const names = p.names();
    assert.ok(names.includes("p:swell.step1"), names.join(" "));
    assert.ok(names.includes("p:swell.step1b"));
    assert.ok(names.some((n) => n.startsWith("p:side_left")));
    p.dispose();
  }
  assert.throws(
    () =>
      make({
        swell: [
          { at: 0.06, width: 0.02 },
          { at: 0.06, width: 0.026 },
          { at: 0.1, width: 0.018 },
        ],
      }),
    /first or last station/,
  );
});

test("swell centre: the middle moves along the normal by station (an arm 26 to 17.6 mm, offset)", () => {
  const p = make({
    swell: {
      stations: [
        { at: 0, width: 0.026 },
        { at: 0.12, width: 0.0176, centre: 0.003 },
      ],
      blend: "linear",
    },
  });
  const [a0, a1] = across(p, -0.001);
  const [b0, b1] = across(p, -0.119);
  near(a1 - a0, 0.026 - (0.0084 * 0.001) / 0.12, 2e-5);
  near(b1 - b0, 0.0176 + (0.0084 * 0.001) / 0.12, 2e-5);
  near((b0 + b1) / 2, 0.003 * (119 / 120), 2e-5);
  near((a0 + a1) / 2, 0.003 * (1 / 120), 2e-5);
  p.dispose();
});

test("swell along v: the width changes with height (an overhanging upper half), also with a border", () => {
  const sw = {
    stations: [
      { at: -0.02, width: 0.02 },
      { at: 0.0, width: 0.02 },
      { at: 0.0, width: 0.026 },
      { at: 0.02, width: 0.026 },
    ],
    blend: "linear" as const,
    axis: "v" as const,
  };
  for (const extra of [{}, { border: { width: 0.003, drop: 0.001 } }]) {
    const p = make({ swell: sw, ...extra });
    assert.ok(p.measure().closed && p.measure().solids === 1);
    const [l0, l1] = across(p, -0.06, -0.015, -0.005);
    const [h0, h1] = across(p, -0.06, 0.005, 0.015);
    near(l1 - l0, 0.02, 3e-4);
    near(h1 - h0, 0.026, 3e-4);
    p.dispose();
  }
});

test("border with an opening and a tapering width (and a step with a centre): one closed solid", () => {
  const p = make({
    swell: {
      stations: [
        { at: 0, width: 0.026 },
        { at: 0.06, width: 0.022, centre: 0.001 },
        { at: 0.06, width: 0.02, centre: 0.001 },
        { at: 0.12, width: 0.0176 },
      ],
      blend: "linear",
    },
    border: { width: 0.003, drop: 0.001 },
    holes: [box(0.03, -0.01, 0.05, 0.01)],
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  const [a0, a1] = across(p, -0.01, -0.005, 0.005);
  near(a1 - a0, 0.026 - (0.004 * 0.01) / 0.06, 3e-4);
  const [b0, b1] = across(p, -0.09, -0.005, 0.005);
  near(b1 - b0, 0.0188, 3e-4);
  // the opening runs through
  assert.throws(() => across(p, -0.04, -0.009, 0.004), /leaves nothing/);
  const names = p.names();
  assert.ok(names.some((n) => n.startsWith("p:hole0.")));
  assert.ok(names.some((n) => n.startsWith("p:border_left")));
  p.dispose();
});

test("zone above a line raised 1.5 mm with a chamfer: the band stands proud, faces named", () => {
  const base = make({});
  const v0 = base.measure().volume;
  base.dispose();
  const p = make({
    panel: {
      region: {
        above: [
          [0, 0.01],
          [0.12, 0.01],
        ],
      },
      raise: 0.0015,
      edge: { chamfer: [0.001, 0.0005] },
    },
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  // the band: 0.12 x 0.01 x 1.5 mm on both sides, less the chamfer's triangle along its edge
  const want = v0 + 2 * 0.12 * 0.01 * 0.0015 - 2 * 0.12 * 0.5 * 0.001 * 0.0005;
  near(m.volume, want, 1e-8);
  const [l0, l1] = across(p, -0.06, -0.015, 0.0);
  const [h0, h1] = across(p, -0.06, 0.0115, 0.019);
  near(l1 - l0, 0.03, 1e-5);
  near(h1 - h0, 0.033, 1e-5);
  const names = p.names().map((n) => n.replace(/#\d+$/, ""));
  for (const f of ["p:panel_top", "p:panel_wall", "p:panel_edge"])
    assert.ok(names.includes(f), f);
  assert.ok(refLines(p).some((l) => /raised 0\.0015 m, edge chamfer/.test(l)));
  p.dispose();
});

test("zone sunk with a round edge and a closed region on one side: a stepped deck", () => {
  const p = make({
    panel: {
      region: box(0.03, -0.01, 0.09, 0.01),
      depth: 0.002,
      edge: { round: 0.001 },
      on: "left",
    },
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  const [a0, a1] = across(p, -0.06, -0.005, 0.005);
  near(a1 - a0, 0.028, 1e-5);
  near(a0, -0.015, 1e-5);
  const names = p.names().map((n) => n.replace(/#\d+$/, ""));
  for (const f of ["p:panel_floor", "p:panel_wall", "p:panel_edge"])
    assert.ok(names.includes(f), f);
  assert.throws(
    () =>
      make({
        panel: {
          region: box(0.03, -0.01, 0.09, 0.01),
          depth: 0.001,
          edge: { round: 0.002 },
        },
      }),
    /more than the step/,
  );
  p.dispose();
});

test("features land on the shaped plate: a pocket on the tapered, bordered side and on a zone's top", async () => {
  const steps = [
    {
      id: "plate",
      kind: "profile",
      stage: "form",
      params: {
        plane: "left",
        outline: PLATE,
        width: 0.03,
        swell: {
          stations: [
            { at: 0, width: 0.026 },
            { at: 0.12, width: 0.0176 },
          ],
          blend: "linear",
        },
        border: { width: 0.003, drop: 0.001 },
        holes: [box(0.03, -0.01, 0.05, 0.005)],
        panel: {
          region: {
            above: [
              [0, 0.01],
              [0.12, 0.01],
            ],
          },
          raise: 0.0015,
        },
      },
    },
    {
      id: "pk",
      kind: "pocket",
      stage: "features",
      inputs: ["plate"],
      params: {
        face: "plate:side_left",
        outline: { rounded: [0.012, 0.006, 0.001] },
        at: [{ rel: "offset_from", point: [0.012, -0.008, -0.09], by: [0, 0] }],
        depth: 0.001,
      },
    },
    {
      id: "pk2",
      kind: "pocket",
      stage: "features",
      inputs: ["pk"],
      params: {
        face: "plate:panel_top",
        outline: { rounded: [0.012, 0.004, 0.001] },
        at: [{ rel: "offset_from", point: [0.014, 0.015, -0.09], by: [0, 0] }],
        depth: 0.0005,
      },
    },
  ];
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      ...s,
      solid: "w",
      stage: s.stage as never,
      params: s.params as unknown as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const r = await rebuildHard(cad, doc, {}, undefined, {});
  const p = r.report.results.get("pk2") as Part | undefined;
  assert.ok(p, r.lines.join("\n"));
  const m = p!.measure();
  assert.ok(m.closed && m.solids === 1);
  const names = p!.names().map((n) => n.replace(/#\d+$/, ""));
  assert.ok(
    names.some((n) => n.startsWith("pk:")),
    names.join(" "),
  );
  assert.ok(
    names.some((n) => n.startsWith("pk2:")),
    names.join(" "),
  );
});
