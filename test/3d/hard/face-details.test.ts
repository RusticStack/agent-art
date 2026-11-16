// Details that follow a profile's own outline: rounded ridges lying ON a flat side along an
// outline stretch (leaning, varying length, on a raised band, never past the edge), a panel
// following a stretch of the outline at an offset, and a band running round a fillet. Their
// faces carry names a colour reaches; the body joins and takes the finish.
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
import { partMesh } from "../../../src/core3d/place/index.ts";

const cad = await loadCad();

// a leaning handle: the front runs from the top down and back
const HANDLE = {
  start: [0, 0],
  segments: [
    { to: [0.05, 0], name: "top" },
    { to: [0.06, -0.075], name: "back" },
    { to: [0.035, -0.08], name: "low" },
    { to: [0, 0], name: "front" },
  ],
};
const RIDGES = {
  on: "left",
  along: ["front"],
  inset: 0.0015,
  count: 8,
  width: 0.003,
  height: 0.0015,
  length: [0.012, 0.008],
  lean: 30,
  band: { width: 0.007, height: 0.001 },
};
const handle = (extra: object) =>
  buildProfile(cad, "fg", {
    outline: HANDLE,
    plane: "left",
    width: 0.024,
    across: { pillow: { edge: 0.014, reach: 0.005 } },
    ...extra,
  } as unknown as ProfileSpec);

test("ridges on a face: rounded leaning bars on a band along the front, inside the outline", () => {
  const p = handle({ ridges: RIDGES });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1 && cad.isValid(p.shape));
  const b = cad.bounds(p.shape, true);
  // nothing past the outline: the body's box in the left plane is the outline's
  assert.ok(b.min[1] > -0.0801 && b.max[1] < 1e-6, `v ${b.min[1]} ${b.max[1]}`);
  assert.ok(b.max[2] < 1e-6 && b.min[2] > -0.0601, `u ${b.min[2]} ${b.max[2]}`);
  // on the left side only: the band and a bar stand out of the left face, the right is the body's
  assert.ok(
    Math.abs(b.max[0] - (0.012 + 0.001 + 0.0015)) < 2e-5,
    `left ${b.max[0]}`,
  );
  assert.ok(Math.abs(b.min[0] + 0.012) < 1e-6, `right ${b.min[0]}`);
  const names = new Set(p.faces({}).items.map((f) => f.base));
  for (const n of [
    "fg:ridge_top",
    "fg:ridge_foot",
    "fg:band_top",
    "fg:band_side",
    "fg:pillow_left",
    "fg:side_left",
  ])
    assert.ok(names.has(n), `${n} in ${[...names].join(", ")}`);
  // the mesh carries the ridge faces as their own region (a colour reaches them)
  const mesh = partMesh(cad, p);
  const r = mesh.regions.findIndex((x) => x.name.startsWith("fg:ridge_top"));
  assert.ok(
    r >= 0 && [...mesh.region].includes(r),
    mesh.regions.map((x) => x.name).join(", "),
  );
  assert.match(
    refLines(p).join(" "),
    /ridges: 8 round bar\(s\) 0\.003 m wide, 0\.0015 m high, lying on the left side along front \(0\.08732 m\),.* m pitch, 0\.0015 m in from the edge, 0\.008 to 0\.012 m long, leaning 30 deg, round ends, on a band 0\.007 m wide 0\.001 m high/,
  );
  p.dispose();
});

test("ridges on a face: a bar past the outline and a pitch that does not fit are refused with the call that works", () => {
  assert.throws(
    () => handle({ ridges: { ...RIDGES, band: undefined, length: 0.05 } }),
    /ridge 1 of 8 runs past the outline near .*give a larger inset, a shorter length or a smaller lean/s,
  );
  assert.throws(
    () => handle({ ridges: { ...RIDGES, count: 30 } }),
    /30 ridges 0\.003 m wide at 30 deg do not fit.*give count at most \d+/s,
  );
  // the edge-wrapping ridges stay as they were
  const w = handle({
    ridges: {
      side: "front",
      count: 6,
      width: 0.003,
      height: 0.002,
      length: 0.008,
    },
  });
  assert.match(
    refLines(w).join(" "),
    /ridges: 6 of 6 ridge\(s\) .* round tips/,
  );
  w.dispose();
});

test("ridges cut as grooves: slots across the front, through or into one side, their ends slits on the sides", () => {
  const plain = handle({});
  const v0 = plain.measure().volume;
  const b0 = cad.bounds(plain.shape, true);
  plain.dispose();
  const GROOVES = {
    on: "both",
    along: ["front"],
    count: 8,
    width: 0.0025,
    height: 0.012,
    length: 0.006,
    lean: 20,
    cut: true,
  };
  const p = handle({ ridges: GROOVES });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1 && cad.isValid(p.shape));
  // nothing added: the box is the plain body's, the volume less by about 8 slots
  const b = cad.bounds(p.shape, true);
  for (const k of [0, 1, 2] as const) {
    assert.ok(Math.abs(b.min[k] - b0.min[k]) < 1e-6, `min ${k}`);
    assert.ok(Math.abs(b.max[k] - b0.max[k]) < 1e-6, `max ${k}`);
  }
  const lost = (v0 - m.volume) * 1e6;
  assert.ok(lost > 0.8 && lost < 3.5, `${lost} cm3`);
  const names = new Set(p.faces({}).items.map((f) => f.base));
  assert.ok(names.has("fg:groove_wall"), [...names].join(", "));
  assert.ok(!names.has("fg:groove_floor"), "through: no floor");
  assert.match(
    refLines(p).join(" "),
    /ridges \(grooves\): 8 groove\(s\) 0\.0025 m wide cut into front .* 0\.006 m deep from the edge, 0\.012 m in from both sides, .* leaning 20 deg, round inner ends, the first at .*; \d+ groove faces/,
  );
  p.dispose();
  // into the left side only, 2 mm deep: a floor, the right side untouched
  const q = handle({ ridges: { ...GROOVES, on: "left", height: 0.002 } });
  const qn = new Set(q.faces({}).items.map((f) => f.base));
  assert.ok(qn.has("fg:groove_floor") && qn.has("fg:groove_wall"));
  const floor = q.faces({}).items.find((f) => f.base === "fg:groove_floor")!;
  assert.ok(
    Math.abs(floor.point[0] - (0.012 - 0.002)) < 2e-4,
    `${floor.point}`,
  );
  const lostQ = (v0 - q.measure().volume) * 1e6;
  assert.ok(lostQ > 0 && lostQ < lost / 3, `${lostQ} cm3`);
  q.dispose();
});

const GRIP = {
  start: [0, 0],
  segments: [
    { to: [0.03, 0], name: "top" },
    { to: [0.05, -0.04], name: "back" },
    { to: [0.15, -0.05], name: "strut_top" },
    { to: [0.15, -0.066], name: "strut_end" },
    { to: [0.06, -0.08], name: "strut_low" },
    { to: [0.045, -0.1], name: "heel" },
    { to: [0.01, -0.1], name: "low" },
    { to: [0, 0], name: "front" },
  ],
  corners: [{ at: "back", fillet: 0.012 }],
};
const grip = (extra: object) =>
  buildProfile(cad, "g", {
    outline: GRIP,
    plane: "left",
    width: 0.03,
    across: { pillow: { edge: 0.018, reach: 0.006 } },
    ...extra,
  } as unknown as ProfileSpec);

test("panel and band: a panel following the grip's outline, a back band round the fillet into the strut", () => {
  const base = grip({});
  const v0 = base.measure().volume;
  base.dispose();
  const p = grip({
    panel: {
      offset: 0.006,
      from: "low",
      to: "top",
      depth: 0.0008,
      corner: 0.003,
      on: "both",
    },
    band: {
      along: ["back", "back.fillet", "strut_top"],
      width: 0.005,
      raise: 0.001,
    },
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1 && cad.isValid(p.shape));
  const names = new Set(p.faces({}).items.map((f) => f.base));
  for (const n of [
    "g:panel_floor",
    "g:panel_wall",
    "g:band_top",
    "g:band_wall",
  ])
    assert.ok(names.has(n), `${n} in ${[...names].join(", ")}`);
  const line = refLines(p).join(" ");
  assert.match(
    line,
    /panel: over low to top, 0\.006 m in from the outline, corners 0\.003 m, pressed 0\.0008 m in on both sides; area [\d.]+ cm2; faces g:panel_floor, g:panel_wall/,
  );
  assert.match(
    line,
    /band: along back to strut_top \([\d.]+ m of outline\), 0 to 0\.005 m in, raised 0\.001 m on both sides; faces g:band_top, g:band_wall/,
  );
  assert.notEqual(Math.round(m.volume * 1e9), Math.round(v0 * 1e9));
  assert.throws(
    () => grip({ panel: { offset: 0.006, from: "low", to: "top" } }),
    /panel needs depth \(pressed in\) or raise/,
  );
  p.dispose();
});

test("ridges, panel and band: the pieces join a body and take the finish, one closed solid", async () => {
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
          start: [-0.01, -0.005],
          segments: [
            { to: [0.2, -0.005] },
            { to: [0.2, 0.03] },
            { to: [-0.01, 0.03] },
          ],
          close: true,
        },
      },
    },
    {
      id: "fg",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.024,
        outline: HANDLE,
        across: { pillow: { edge: 0.014, reach: 0.005 } },
        ridges: { ...RIDGES, on: "both" },
      },
    },
    {
      id: "g",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.03,
        outline: {
          ...GRIP,
          start: [0.08, 0],
          segments: GRIP.segments.map((s) => ({
            ...s,
            to: [s.to[0]! + 0.08, s.to[1]!],
          })),
        },
        across: { pillow: { edge: 0.018, reach: 0.006 } },
        panel: { offset: 0.006, from: "low", to: "top", depth: 0.0008 },
        band: {
          along: ["back", "back.fillet", "strut_top"],
          width: 0.005,
          raise: 0.001,
        },
      },
    },
    {
      id: "all",
      kind: "union",
      inputs: ["body", "fg", "g"],
      params: { union: "all" },
    },
    {
      id: "fin",
      kind: "finish",
      inputs: ["all"],
      params: { clamp: true, rules: [{ chamfer: 0.0005, edges: "outer" }] },
    },
  ];
  const doc = addOps(
    createDoc({ name: "fd", solids: [{ name: "w", kind: "exact" }] }).doc,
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
  // the finish refuses a vertex looser than half its size (0.25 mm here)
  const tol = cad.tolerance(p.shape);
  assert.ok(tol.vertex < 2.5e-4, `loosest vertex ${tol.vertex} m at ${tol.at}`);
  assert.ok(
    !lines.some((l) => /finished the joined part/.test(l)),
    lines.join("\n"),
  );
  b.dispose();
});
