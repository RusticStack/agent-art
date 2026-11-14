// Shaped depth of a profile body: taper, section (half-round, tube), swell and a second view.
// Each is built on generated outlines and checked for validity, the stated widths measured
// back at stations (a thin slab cut at the station, exact bounds), the face names kept, and a
// feature by ref landing on the side face the view sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";
import { ORIGIN_PX, tracedBody } from "./traced-body.ts";

const cad = await loadCad();

const poly = (pts: [number, number][]): LoopSpec =>
  ({
    start: pts[0]!,
    segments: [...pts.slice(1), pts[0]!].map((to) => ({ to })),
  }) as LoopSpec;

/** Side outline in the left plane: u 0..0.1 m (world z 0..-0.1), v 0..0.04 m (world y). */
const SIDE = poly([
  [0, 0],
  [0.1, 0],
  [0.1, 0.04],
  [0, 0.04],
]);

const make = (spec: Partial<ProfileSpec>, id = "q") =>
  buildProfile(cad, id, { outline: SIDE, width: 0.03, ...spec } as ProfileSpec);

/** Extent along `along` (0 x, 1 y, 2 z) of the part's slice 4 um thick at `at` on axis `on`. */
function extentAt(
  p: Part,
  on: 0 | 1 | 2,
  at: number,
  along: 0 | 1 | 2,
): [number, number] {
  const big = 1;
  const t = 0.000002;
  const lo: [number, number, number] = [-big, -big, -big];
  const hi: [number, number, number] = [big, big, big];
  lo[on] = at - t;
  hi[on] = at + t;
  const box = Part.extrude(cad, {
    id: "slab",
    section: {
      start: [lo[0], lo[1]],
      segments: [
        { to: [hi[0], lo[1]] },
        { to: [hi[0], hi[1]] },
        { to: [lo[0], hi[1]] },
        { to: [lo[0], lo[1]] },
      ],
      plane: "front",
      at: lo[2],
    },
    distance: hi[2] - lo[2],
  });
  const c = p.copy();
  c.intersect(box);
  const b = c.bounds();
  c.dispose();
  return [b.min[along], b.max[along]];
}
const widthAt = (p: Part, on: 0 | 1 | 2, at: number, along: 0 | 1 | 2 = 0) => {
  const [a, b] = extentAt(p, on, at, along);
  return b - a;
};
const near = (got: number, want: number, tol = 2e-5, what = "") =>
  assert.ok(
    Math.abs(got - want) <= tol,
    `${what}: ${got.toFixed(6)} m, want ${want.toFixed(6)} m`,
  );
const closed = (p: Part) => {
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, "closed, one solid");
};

test("taper: widths at the top and bottom as stated, linear between; side names kept", () => {
  const p = make({ across: { taper: [0.02, 0.03] } });
  closed(p);
  // the taper runs from 0.1 mm below the outline to 0.1 mm above it
  const w = (y: number) => 0.03 + ((0.02 - 0.03) * (y + 1e-4)) / (0.04 + 2e-4);
  for (const y of [0.002, 0.02, 0.038])
    near(widthAt(p, 1, y), w(y), 2e-5, `y ${y}`);
  const names = p.names();
  // the outline's sides keep their names; the slanted sides keep the flat sides' names
  for (const k of [0, 1, 2, 3])
    assert.ok(names.includes(`q:${k}`), `side ${k}`);
  assert.ok(names.includes("q:side_left") && names.includes("q:side_right"));
  p.dispose();
});

test("swell, linear: the width along the outline by stations, straight between", () => {
  const p = make({
    blend: "linear",
    swell: [
      { at: 0, width: 0.02 },
      { at: 0.05, width: 0.04 },
      { at: 0.1, width: 0.02 },
    ],
    width: 0.05,
  });
  closed(p);
  // left plane: u runs along -z
  near(widthAt(p, 2, -0.05), 0.04, 2e-5, "middle station");
  near(widthAt(p, 2, -0.025), 0.03, 2e-5, "between");
  near(widthAt(p, 2, -0.09), 0.024, 2e-5, "near the end");
  // the swelled sides keep the flat sides' names (in pieces)
  assert.ok(
    p.names().some((n) => /^q:side_(left|right)/.test(n)),
    p.names().join(", "),
  );
  assert.ok(!p.names().some((n) => n.startsWith("q:swell.")));
  assert.ok(p.names().includes("q:1"));
  p.dispose();
});

test("section: a half-round body (flat bottom, round top) from a side outline", () => {
  const r = 0.015;
  const p = make({
    width: 0.04,
    across: {
      section: {
        start: [-r, 0],
        segments: [{ to: [r, 0] }, { to: [-r, 0], through: [0, r] }],
      } as LoopSpec,
    },
  });
  closed(p);
  for (const y of [0.002, 0.008, 0.012])
    near(widthAt(p, 1, y), 2 * Math.sqrt(r * r - y * y), 5e-5, `y ${y}`);
  // the side outline still bounds it along u and is no taller than the half-round
  const b = p.measure().bounds;
  near(b.max[1], r, 5e-5, "top");
  near(b.min[2], -0.1, 5e-5, "end");
  assert.ok(p.names().some((n) => n.startsWith("q:section.")));
  p.dispose();
});

test("section: a tube (a ring section) from a side outline is hollow", () => {
  const p = make({
    width: 0.04,
    outline: poly([
      [0, -0.02],
      [0.1, -0.02],
      [0.1, 0.02],
      [0, 0.02],
    ]),
    across: {
      section: {
        circle: { center: [0, 0], radius: 0.012 },
        holes: [{ circle: { center: [0, 0], radius: 0.009 } }],
      } as unknown as LoopSpec,
    },
  });
  closed(p);
  near(
    p.measure().volume,
    Math.PI * (0.012 ** 2 - 0.009 ** 2) * 0.1,
    1e-8,
    "volume",
  );
  near(widthAt(p, 1, 0), 0.024, 5e-5, "outer width at the axis");
  // a slab at the axis through the bore: the wall is 3 mm on each side
  const [z0] = extentAt(p, 0, 0, 1);
  near(z0, -0.012, 5e-5, "bottom of the wall");
  p.dispose();
});

test("views: a second outline from the top cuts the plan shape", () => {
  // top plane: x along +X, y along -Z (top normal +Y, xDir +X)
  const p = make({
    width: 0.04,
    views: [
      {
        plane: "top",
        outline: poly([
          [-0.02, 0],
          [0.02, 0],
          [0.01, 0.1],
          [-0.01, 0.1],
        ]),
      },
    ],
  });
  closed(p);
  const wAt = (z: number) => widthAt(p, 2, z);
  const w0 = wAt(-0.01);
  const w1 = wAt(-0.09);
  assert.ok(Math.abs(w0 - w1) > 0.015, `plan narrows: ${w0} -> ${w1}`);
  assert.ok(p.names().some((n) => n.startsWith("q:view0.")));
  p.dispose();
});

async function tracedWith(across: unknown, swell?: unknown) {
  const steps = [
    {
      id: "housing",
      kind: "profile",
      stage: "form",
      inputs: [] as string[],
      params: {
        outline: { ref: "housing" },
        width: 0.04,
        across,
        ...(swell ? { swell } : {}),
      },
    },
    {
      id: "win1",
      kind: "pocket",
      stage: "features",
      inputs: ["housing"],
      params: { outline: { ref: "window_1", offset: -0.001 }, depth: 0.003 },
    },
  ];
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "t", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      ...s,
      solid: "t",
      stage: s.stage as Stage,
      params: s.params as unknown as JsonObject,
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
  ).rebuild(doc);
}

test("a feature by ref lands on the side face the view sees, on a tapered and on a swelled body", async () => {
  for (const [across, swell] of [
    [{ taper: [0.03, 0.04] }, undefined],
    [
      "flat",
      [
        { at: -0.08, width: 0.03 },
        { at: 0.07, width: 0.044 },
      ],
    ],
  ] as const) {
    const r = await tracedWith(across, swell);
    assert.equal(r.ok, true, r.error?.message ?? "");
    const win = r.results.get("win1") as Part;
    const line = refLines(win).join("\n");
    const m = /on face "([^"]+)" \(facing (.*?)\), centre/.exec(line);
    assert.ok(m, line);
    assert.match(m![2]!, /left/, line);
    // tapered: the slanted side keeps the flat side's name; swelled: a swell face
    assert.match(m![1]!, /^housing:side_left(#\d+)?$/, line);
    closed(win);
  }
});
