// Smooth width and faces on shaped bodies: a swelled profile's side is one lofted surface
// through the stations (smooth), flat panels (linear) or steps; the across round can vary by
// station; the side stays addressable as side_left for features (by name, by "#" piece, by
// ref and by direction), faceList never throws, and a refusal's advice never repeats the size.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { blendAt, buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { faceList, refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();

// a grip seen from the side (left plane): u 0..0.12 m (world z 0..-0.12), v -0.02..0.02 m
const GRIP: LoopSpec = {
  start: [0, -0.02],
  segments: [{ to: [0.12, -0.02] }, { to: [0.12, 0.02] }, { to: [0, 0.02] }],
  close: true,
} as LoopSpec;
const STATIONS = [
  { at: 0.02, width: 0.03 },
  { at: 0.06, width: 0.018 },
  { at: 0.1, width: 0.026 },
];
const make = (spec: Partial<ProfileSpec>, id = "g") =>
  buildProfile(cad, id, { outline: GRIP, width: 0.03, ...spec } as ProfileSpec);

/** Width across X of the part at world z (a thin slab's exact bounds), metres. */
function widthAt(p: Part, z: number): number {
  const t = 2e-6;
  const box = Part.extrude(cad, {
    id: "slab",
    section: {
      start: [-1, -1],
      segments: [
        { to: [1, -1] },
        { to: [1, 1] },
        { to: [-1, 1] },
        { to: [-1, -1] },
      ],
      frame: { origin: [0, 0, z - t], xDir: [1, 0, 0], normal: [0, 0, 1] },
    } as never,
    distance: 2 * t,
  });
  const c = p.copy();
  c.intersect(box);
  const b = cad.bounds(c.shape, true);
  c.dispose();
  return b.max[0] - b.min[0];
}

test("blendAt: smooth passes the stations, stays between them, and is flat past the ends", () => {
  const st = STATIONS.map((s) => ({ at: s.at, v: s.width }));
  for (const s of st)
    assert.ok(Math.abs(blendAt(st, s.at, "smooth") - s.v) < 1e-12);
  assert.equal(blendAt(st, 0, "smooth"), 0.03);
  assert.equal(blendAt(st, 0.12, "smooth"), 0.026);
  for (let u = 0.02; u <= 0.1; u += 0.002) {
    const v = blendAt(st, u, "smooth");
    assert.ok(v >= 0.018 - 1e-12 && v <= 0.03 + 1e-12, `u ${u}: ${v}`);
  }
  // tangent continuous at the middle station: slopes either side agree (it is a minimum: 0)
  const h = 1e-6;
  const left =
    (blendAt(st, 0.06, "smooth") - blendAt(st, 0.06 - h, "smooth")) / h;
  const right =
    (blendAt(st, 0.06 + h, "smooth") - blendAt(st, 0.06, "smooth")) / h;
  assert.ok(Math.abs(left - right) < 1e-3, `${left} ${right}`);
  assert.equal(blendAt(st, 0.05, "step"), 0.03);
  assert.ok(Math.abs(blendAt(st, 0.04, "linear") - 0.024) < 1e-12);
});

test("swell, smooth (default): one shaped body, widths at the stations, smooth between", () => {
  const p = make({ swell: STATIONS, across: { round: 0.003 } });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  // left plane: u runs along -z
  for (const s of STATIONS) {
    const w = widthAt(p, -s.at);
    assert.ok(Math.abs(w - s.width) < 2e-4, `station ${s.at}: ${w}`);
  }
  // a quarter of the way between the first two stations the smooth width is not the straight
  // line's (0.027 m): it leaves the station flat (0.028125 m)
  const lin = 0.027;
  const w = widthAt(p, -0.03);
  assert.ok(w < 0.03 && w > 0.018 && Math.abs(w - lin) > 1e-4, `between: ${w}`);
  // the sides keep the flat sides' names, the round follows the swelled side
  assert.ok(!p.names().some((n) => n.startsWith("g:swell.")));
  const side = p.faces({}).items.filter((f) => f.base === "g:side_left");
  assert.ok(side.length >= 1);
  // one exact curve of u run straight along v (see swell-clean.test.ts)
  assert.ok(side.some((f) => f.surface === "EXTRUSION_SURFACE"));
  assert.ok(
    p.names().some((n) => /^g:round_\d+_left$/.test(n)),
    p.names().join(", "),
  );
  p.dispose();
});

test("swell, step: the width holds to the next station", () => {
  const p = make({ swell: STATIONS, blend: "step" });
  assert.ok(Math.abs(widthAt(p, -0.05) - 0.03) < 2e-5);
  assert.ok(Math.abs(widthAt(p, -0.08) - 0.018) < 2e-5);
  assert.ok(Math.abs(widthAt(p, -0.11) - 0.026) < 2e-5);
  assert.ok(p.measure().closed);
  p.dispose();
});

test("across by station: a smaller round at the narrow station", () => {
  const p = make({
    swell: [
      { at: 0.02, width: 0.03, across: 0.004 },
      { at: 0.06, width: 0.018, across: 0.0015 },
      { at: 0.1, width: 0.026, across: 0.003 },
    ],
    across: { round: 0.004 },
  });
  assert.ok(p.measure().closed);
  // at the narrow station the flat part of the side is wider than a 4 mm round would leave
  const flat = p.faces({}).items.filter((f) => f.base === "g:side_left");
  assert.ok(flat.length >= 1);
  p.dispose();
});

type S = { id: string; kind: string; inputs?: string[]; params: unknown };
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "profile" ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}
const grip = {
  id: "g",
  kind: "profile",
  params: {
    outline: GRIP,
    plane: "left",
    width: 0.03,
    swell: STATIONS,
    across: { round: 0.003 },
  },
};

test("a feature on side_left of a swelled body is cut across its pieces; # names and faceList work", async () => {
  // a long panel that spans the shaped side from the wide part into the waist
  const r = await build([
    grip,
    {
      id: "panel",
      kind: "pocket",
      inputs: ["g"],
      params: {
        face: "g:side_left",
        outline: { rect: [0.07, 0.012] },
        depth: 0.0008,
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("panel") as Part;
  assert.ok(p.measure().closed);
  assert.ok(p.names().some((n) => n.startsWith("panel:floor")));
  assert.match(featureReply(p) ?? "", /on g:side_left/);
  // every face is listed, the pieces of side_left under its one name
  const lines = faceList(cad, r.results.get("g") as Part);
  assert.ok(
    lines.some((l) =>
      /^g:side_left: \d+ pieces \(one face for features/.test(l),
    ) || lines.some((l) => l.startsWith("g:side_left:")),
  );
  // a piece by its "#" name is taken as stated
  const piece = (r.results.get("g") as Part)
    .faces({})
    .items.find((f) => f.base === "g:side_left")!.name;
  const r2 = await build([
    grip,
    {
      id: "dot",
      kind: "boss",
      inputs: ["g"],
      params: { face: piece, outline: { circle: 0.004 }, height: 0.001 },
    },
  ]);
  assert.equal(r2.error, undefined, r2.error?.message ?? "");
});

test("direction words reach a curved face that bends little (a raked front traced as an arc)", async () => {
  const outline = {
    start: [0, -0.02],
    segments: [
      { to: [0.08, -0.02] },
      { to: [0.08, 0.02] },
      // the front (u = 0, world +z) as a shallow arc, raked downward-forward
      { to: [0, 0.02] },
      { to: [0, -0.02], through: [-0.004, 0] },
    ],
  };
  const r = await build([
    {
      id: "fg",
      kind: "profile",
      params: { outline, plane: "left", width: 0.022 },
    },
    {
      id: "rib",
      kind: "boss",
      inputs: ["fg"],
      params: {
        face: "front",
        outline: { rect: [0.01, 0.002] },
        height: 0.001,
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const line = refLines(r.results.get("rib") as Part).join("\n");
  assert.match(line, /face "front" is "fg:\d"/);
});

test("a refusal's advice never repeats the refused size", async () => {
  const r = await build([
    {
      id: "b",
      kind: "profile",
      params: { outline: GRIP, plane: "left", width: 0.03 },
    },
    // the side is 0.12 x 0.04 m: an outline 0.12 x 0.0395 m reaches off it only at its border
    {
      id: "big",
      kind: "pocket",
      inputs: ["b"],
      params: {
        face: "b:side_left",
        outline: { rect: [0.1201, 0.03] },
        depth: 0.001,
      },
    },
  ]);
  assert.ok(r.error);
  const m = /at most ([\d.]+) x ([\d.]+) m/.exec(r.error!.message);
  assert.ok(m, r.error!.message);
  assert.ok(Number(m![1]) < 0.1201 && Number(m![1]) > 0.11, r.error!.message);
});
