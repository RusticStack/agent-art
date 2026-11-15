// A border on a profile: a wide shaped fall from the face to the outline, its width varying by
// outline stretch, on one or both sides; a piece standing proud with the drop under it; a loop
// whose inner edges take the same section as the outer ones. Each a closed solid that joins and
// takes the finish.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

const RECT = {
  start: [0, 0],
  segments: [
    { to: [0.1, 0], name: "low" },
    { to: [0.1, 0.04], name: "back" },
    { to: [0, 0.04], name: "top" },
    { to: [0, 0], name: "front" },
  ],
};
const make = (extra: object) =>
  buildProfile(cad, "h", {
    outline: RECT,
    plane: "left",
    width: 0.03,
    ...extra,
  } as unknown as ProfileSpec);

/** Thickness across x at (u, v) of the left plane, and the top (+x) side's height there. */
function at(p: Part, u: number, v: number): { thick: number; top: number } {
  const rod = Part.extrude(cad, {
    id: "rod",
    section: {
      start: [-0.0002, -0.0002],
      segments: [
        { to: [0.0002, -0.0002] },
        { to: [0.0002, 0.0002] },
        { to: [-0.0002, 0.0002] },
      ],
      close: true,
      frame: { origin: [-0.05, v, -u], xDir: [0, 0, 1], normal: [1, 0, 0] },
    } as never,
    distance: 0.1,
  });
  const c = p.copy();
  c.intersect(rod);
  const b = cad.bounds(c.shape, true);
  c.dispose();
  return { thick: b.max[0] - b.min[0], top: b.max[0] };
}

test("border: a wide chamfer falls from the face to the outline; the reply names its faces", () => {
  const p = make({ border: { width: 0.006, drop: 0.003 } });
  assert.ok(p.measure().closed && cad.isValid(p.shape));
  // the middle holds the width, half way across the border it has fallen half the drop
  assert.ok(Math.abs(at(p, 0.05, 0.02).thick - 0.03) < 1e-5);
  // (the probe is 0.4 mm wide: it reads the thickness 0.2 mm further in)
  assert.ok(
    Math.abs(at(p, 0.05, 0.003).thick - 0.0272) < 5e-5,
    `${at(p, 0.05, 0.003).thick}`,
  );
  const names = new Set(p.faces({}).items.map((f) => f.base));
  for (const n of [
    "h:border_left",
    "h:border_right",
    "h:side_left",
    "h:low",
    "h:top",
  ])
    assert.ok(names.has(n), `${n} in ${[...names].join(", ")}`);
  // one chamfer facet per outline side and side: 8, the middle one face each side
  assert.equal(
    p.faces({}).items.filter((f) => f.base === "h:border_left").length,
    4,
  );
  assert.equal(
    p.faces({}).items.filter((f) => f.base === "h:side_left").length,
    1,
  );
  assert.match(
    refLines(p).join(" "),
    /border: 0\.006 m wide chamfer in 1 facet\(s\), falling 0\.003 m, on both sides; faces h:border_left, h:border_right; the middle h:side_left is 1 face/,
  );
  p.dispose();
});

test("border: width by stretch, rounded, on one side; a stretch of width 0 stays upright", () => {
  const p = make({
    border: {
      width: 0.004,
      drop: 0.003,
      profile: "round",
      side: "left",
      stretches: [
        { from: "low", to: "low", width: 0.012 },
        { sides: ["back"], width: 0 },
      ],
    },
  });
  assert.ok(p.measure().closed && cad.isValid(p.shape));
  // 6 mm in from the low side the wide border still falls; 6 mm in from the top it is level
  const low = at(p, 0.05, 0.006);
  const top = at(p, 0.05, 0.034);
  assert.ok(low.top < 0.015 - 2e-4 && low.top > 0.012, `low ${low.top}`);
  assert.ok(Math.abs(top.top - 0.015) < 1e-5, `top ${top.top}`);
  // the back stretch: the face runs to the outline at full height
  assert.ok(Math.abs(at(p, 0.0995, 0.02).top - 0.015) < 1e-5);
  // the right side stays flat
  assert.ok(
    Math.abs(at(p, 0.05, 0.001).thick - (0.015 + at(p, 0.05, 0.001).top)) <
      1e-5,
  );
  const line = refLines(p).join(" ");
  assert.match(line, /0\.012 m wide \(least 0 m\) round in 3 facet\(s\)/);
  assert.match(
    line,
    /on the left side; 0\.012 m over low; 0 m over back; faces h:border_left;/,
  );
  p.dispose();
});

test("border: a wide fall meeting an upright side at a shallow angle ends in a ramp, not down that side", () => {
  // the corner arc's last piece meets the upright back at a shallow angle: without the ramp the
  // arc's 12 mm fall would slide the whole back down to the low side
  const p = make({
    outline: {
      start: [0, 0],
      segments: [
        { to: [0.1, 0], name: "low" },
        { to: [0.1, 0.03], name: "back" },
        { to: [0.08, 0.045], through: [0.095, 0.041], name: "corner" },
        { to: [0, 0.045], name: "top" },
      ],
      close: true,
    },
    border: {
      width: 0.012,
      drop: 0.004,
      stretches: [{ sides: ["back", "low"], width: 0 }],
    },
  });
  assert.ok(p.measure().closed && cad.isValid(p.shape));
  // along the back below the ramp (a border width under the corner) the face is level to the edge
  for (const v of [0.003, 0.01, 0.016])
    assert.ok(
      Math.abs(at(p, 0.0995, v).top - 0.015) < 1e-5,
      `back at ${v}: ${at(p, 0.0995, v).top}`,
    );
  p.dispose();
});

test("border: a proud piece keeps the drop under its proud height; bad values are refused with the call that works", () => {
  const p = make({
    proud: 0.005,
    border: { width: 0.007, drop: 0.003, side: "left" },
  });
  assert.match(
    refLines(p).join(" "),
    /Stands 0\.005 m proud: the face behind at 0\.01 m from the centre, the wall 0\.002 m above it/,
  );
  p.dispose();
  assert.throws(
    () => make({ proud: 0.002, border: { width: 0.007, drop: 0.003 } }),
    /falls 0\.003 m but the piece stands only 0\.002 m proud.*give drop: 0\.0014 or less/s,
  );
  assert.throws(
    () => make({ border: { width: 0.007, drop: 0.02 } }),
    /border drop 0\.02 m is not between 0 and half the width/,
  );
  assert.throws(
    () =>
      make({
        border: {
          width: 0.007,
          drop: 0.002,
          stretches: [{ from: "nose", to: "low", width: 0.01 }],
        },
      }),
    /no outline side has that name.*low, back, top, front/s,
  );
  assert.throws(
    () =>
      make({
        border: { width: 0.007, drop: 0.002 },
        across: { chamfer: 0.001 },
      }),
    /border and across both shape the flat sides/,
  );
});

test("loop: the inner outline takes the same round section as the outer one, in one statement", () => {
  const p = make({
    width: 0.012,
    loop: {
      inner: {
        start: [0.015, 0.008],
        segments: [
          { to: [0.085, 0.008] },
          { to: [0.085, 0.032], through: [0.094, 0.02] },
          { to: [0.015, 0.032] },
          { to: [0.015, 0.008], through: [0.006, 0.02] },
        ],
      },
      section: { round: 0.003 },
    },
  });
  assert.ok(p.measure().closed && cad.isValid(p.shape));
  // the bar between the outer and inner outline: 8 mm wide, rounded from both edges
  const mid = at(p, 0.05, 0.004);
  const nearInner = at(p, 0.05, 0.0075);
  const nearOuter = at(p, 0.05, 0.0005);
  assert.ok(Math.abs(mid.thick - 0.012) < 1e-5, `middle ${mid.thick}`);
  assert.ok(
    nearInner.thick < 0.0105 && nearOuter.thick < 0.0105,
    `${nearInner.thick} ${nearOuter.thick}`,
  );
  const names = new Set(p.faces({}).items.map((f) => f.base));
  assert.ok(
    [...names].some((n) => n.startsWith("h:hole0.")),
    [...names].join(", "),
  );
  assert.ok(names.has("h:border_left"));
  // a section of half the bar: the rings from both edges meet in a ridge along the bar
  const full = make({
    width: 0.012,
    loop: {
      inner: {
        start: [0.015, 0.008],
        segments: [
          { to: [0.085, 0.008] },
          { to: [0.085, 0.032], through: [0.094, 0.02] },
          { to: [0.015, 0.032] },
          { to: [0.015, 0.008], through: [0.006, 0.02] },
        ],
      },
      section: { round: 0.004 },
    },
  });
  assert.ok(
    full.measure().closed &&
      full.measure().solids === 1 &&
      cad.isValid(full.shape),
  );
  assert.ok(Math.abs(at(full, 0.05, 0.004).thick - 0.012) < 1e-4);
  full.dispose();
  assert.throws(
    () =>
      make({
        width: 0.012,
        loop: {
          inner: { circle: { center: [0.05, 0.02], radius: 0.01 } },
          section: { round: 0.007 },
        },
      }),
    /loop section round 0\.007 m is half the loop's depth/,
  );
  p.dispose();
});

test("a bordered housing and a loop join a body and take the finish: one closed solid", async () => {
  type S = { id: string; kind: string; inputs?: string[]; params: unknown };
  const STAGE: Record<string, string> = {
    profile: "form",
    union: "features",
    finish: "finish",
  };
  const steps: S[] = [
    {
      id: "body",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.02,
        outline: {
          start: [-0.02, -0.01],
          segments: [
            { to: [0.12, -0.01] },
            { to: [0.12, 0.03] },
            { to: [-0.02, 0.03] },
          ],
          close: true,
        },
      },
    },
    {
      id: "h",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.03,
        proud: 0.005,
        outline: RECT,
        border: { width: 0.006, drop: 0.003 },
      },
    },
    {
      id: "guard",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.012,
        outline: {
          start: [0.02, -0.04],
          segments: [
            { to: [0.09, -0.04] },
            { to: [0.09, 0.0] },
            { to: [0.02, 0.0] },
          ],
          close: true,
        },
        loop: {
          inner: {
            start: [0.03, -0.032],
            segments: [
              { to: [0.08, -0.032] },
              { to: [0.08, -0.004] },
              { to: [0.03, -0.004] },
            ],
            close: true,
          },
          section: { round: 0.003 },
        },
      },
    },
    {
      id: "all",
      kind: "union",
      inputs: ["body", "h", "guard"],
      params: { union: "all" },
    },
    {
      id: "fin",
      kind: "finish",
      inputs: ["all"],
      params: { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer" }] },
    },
  ];
  const doc = addOps(
    createDoc({ name: "bf", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (STAGE[s.kind] ?? "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const b = new HardBuilder(cad);
  const r = await b.build(doc);
  const lines = buildReply(r);
  assert.ok(r.ok, lines.join("\n"));
  const p = r.results.get("fin") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  assert.ok(cad.isValid(p.shape));
  assert.ok(cad.tolerance(p.shape).vertex < 1e-4);
  assert.ok(
    !lines.some((l) => /finished the joined part/.test(l)),
    lines.join("\n"),
  );
  b.dispose();
});
