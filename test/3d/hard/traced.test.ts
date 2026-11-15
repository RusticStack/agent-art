// From traced outlines to a solid: outlines by name, features and patterns by ref, weld at the
// union, across profiles, robust traced loops, finish clamp that drops edges with no room, and
// refusals that never advise a zero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { applyFeature } from "../../../src/core3d/hard/features.ts";
import { finishReport, runFinish } from "../../../src/core3d/hard/finish.ts";
import { unionWelds } from "../../../src/core3d/hard/forms.ts";
import { faceList, refLines } from "../../../src/core3d/hard/refs.ts";
import { robustLoop } from "../../../src/core3d/kernel/exact/loop-clean.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";
import { ORIGIN_PX, tracedBody, tracedSteps } from "./traced-body.ts";

const cad = await loadCad();

async function build(steps: ReturnType<typeof tracedSteps>) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "t", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "t",
      stage: s.stage as Stage,
      params: s.params as unknown as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
  const rb = new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
  );
  return rb.rebuild(doc);
}

test("one document builds the traced body: refs, across, weld, features, pattern by ref", async () => {
  const r = await build(tracedSteps(false));
  assert.equal(r.ok, true, r.error?.message ?? "");
  const housing = r.results.get("housing") as Part;
  // stands where it was traced: x 300..940 px -> z +0.075..-0.085; y 200..330 -> 0.025..-0.0075
  const b = housing.measure().bounds;
  assert.ok(
    Math.abs(b.max[2] - 0.075) < 2e-4 && Math.abs(b.min[2] + 0.085) < 2e-4,
  );
  assert.ok(
    Math.abs(b.max[1] - 0.025) < 2e-4 && Math.abs(b.min[1] + 0.0075) < 2e-4,
  );
  // across chamfer: named faces along the traced sides
  assert.ok(housing.names().includes("housing:chamfer_1_left"));
  assert.ok(housing.names().includes("housing:side_left"));
  const body = r.results.get("body") as Part;
  const w = unionWelds(body);
  assert.equal(w.length, 1);
  assert.match(w[0]!, /^rail extended 0\.50 mm into housing \(gap 0\.25 mm/);
  const win = r.results.get("win1") as Part;
  assert.match(refLines(win).join("\n"), /on face "housing:side_left"/);
  const notches = r.results.get("notches") as Part;
  assert.match(
    refLines(notches).join("\n"),
    /5 copies at "notch_1" to "notch_5"/,
  );
  const m = notches.measure();
  assert.ok(m.closed && m.solids === 1);
  // the faces listing carries direction words
  const faces = faceList(cad, housing);
  assert.ok(faces.some((l) => /^housing:side_left: left,/.test(l)));
  assert.ok(faces.some((l) => /raked/.test(l)));
});

test("without a weld the union still refuses the gap, and the advice names weld", async () => {
  const steps = tracedSteps(false).slice(0, 5);
  steps[4]!.params = { weld: 0, union: "all" } as never;
  const r = await build(steps);
  assert.equal(r.ok, false);
  assert.match(r.error!.message, /"rail" does not touch the rest/);
  assert.match(r.error!.message, /weld: 0\.0005/);
});

// Traced loops from a weapon side view (numbers only, centred on their bounds): a 15-side
// opening with near-tangent arcs, an 8-side rounded opening, and a window shrunk by 1 mm.
const FG: LoopSpec = {
  start: [-0.01381, 0.01894],
  segments: [
    { to: [0.01022, 0.01894] },
    { to: [0.01178, 0.01816], through: [0.01109, 0.01873] },
    { to: [0.02196, 0.00466] },
    { to: [0.02201, -0.00962] },
    { to: [0.02093, -0.01226], through: [0.02173, -0.01105] },
    { to: [0.01725, -0.016] },
    { to: [0.00999, -0.01894], through: [0.01392, -0.01822] },
    { to: [-0.00845, -0.01852] },
    { to: [-0.01445, -0.01527], through: [-0.01184, -0.01762] },
    { to: [-0.01851, -0.00937] },
    { to: [-0.02166, -0.00044], through: [-0.02068, -0.00511] },
    { to: [-0.02201, 0.00408] },
    { to: [-0.02148, 0.00694], through: [-0.02193, 0.00555] },
    { to: [-0.01669, 0.01712] },
    { to: [-0.01381, 0.01894], through: [-0.01552, 0.01845] },
  ],
};
const GUARD: LoopSpec = {
  start: [-0.01877, 0.015],
  segments: [
    { to: [0.01762, 0.01498] },
    { to: [0.02541, 0.00779], through: [0.02292, 0.01291] },
    { to: [0.02669, -0.00795] },
    { to: [0.02019, -0.015], through: [0.02499, -0.01289] },
    { to: [-0.02017, -0.01499] },
    { to: [-0.02669, -0.00843], through: [-0.02479, -0.01307] },
    { to: [-0.02659, 0.00722] },
    { to: [-0.01877, 0.015], through: [-0.02428, 0.01272] },
  ],
};
const MAG: LoopSpec = {
  start: [-0.03306, 0.01104],
  segments: [
    { to: [0.03374, 0.01109] },
    { to: [0.03505, 0.00979], through: [0.03466, 0.01071] },
    { to: [0.03505, -0.00979] },
    { to: [0.03373, -0.01109], through: [0.03466, -0.01071] },
    { to: [-0.03311, -0.0106] },
    { to: [-0.03505, -0.00864], through: [-0.03448, -0.01002] },
    { to: [-0.03501, 0.00909] },
    { to: [-0.03306, 0.01104], through: [-0.03444, 0.01047] },
  ],
};

const slab = () =>
  Part.extrude(cad, {
    id: "host",
    section: {
      plane: "left",
      start: [-0.06, -0.04],
      segments: [
        { to: [0.06, -0.04] },
        { to: [0.06, 0.04] },
        { to: [-0.06, 0.04] },
      ],
      close: true,
    },
    distance: [0.015, 0.015],
  });

test("traced loops: framed with the 8-side loop, a 1 mm shrink, and a clear refusal for a draft that removes a side", () => {
  const g = slab();
  applyFeature(cad, g, "g", "framed", {
    face: "host:cap.end",
    outline: { loop: GUARD },
    rim: { width: 0.0035, height: 0.0015, depth: 0.001 },
  });
  assert.ok(g.measure().closed);
  const m = slab();
  const c = robustLoop(MAG, { offset: -0.001 });
  assert.match(c.notes.join(";"), /offset -1\.00 mm/);
  applyFeature(cad, m, "m", "pocket", {
    face: "host:cap.end",
    outline: { loop: c.loop },
    depth: 0.007,
  });
  assert.ok(m.measure().closed);
  const f = slab();
  const fg = robustLoop(FG);
  applyFeature(cad, f, "f", "framed", {
    face: "host:cap.end",
    outline: { loop: fg.loop },
    rim: { width: 0.003, height: 0.0012, depth: 0.0008, slope_out: 10 },
  });
  assert.ok(f.measure().closed);
  assert.throws(
    () =>
      applyFeature(cad, slab(), "h", "framed", {
        face: "host:cap.end",
        outline: { loop: fg.loop },
        rim: {
          width: 0.003,
          height: 0.0012,
          depth: 0.0008,
          slope_out: 20,
          slope_in: 20,
        },
      }),
    /Draft 20 degrees .* closes the outline.*Where: arc from/,
  );
});

test("clamp drops an edge with no room in one line instead of failing the step", () => {
  // a block with a second block joined flush in the middle of its top edge: a T on that edge
  const a = Part.extrude(cad, {
    id: "a",
    section: {
      plane: "front",
      start: [-0.02, 0],
      segments: [
        { to: [0.02, 0] },
        { to: [0.02, 0.01] },
        { to: [-0.02, 0.01] },
      ],
      close: true,
    },
    distance: 0.02,
  });
  const b = Part.extrude(cad, {
    id: "b",
    section: {
      plane: "front",
      start: [-0.005, 0.01],
      segments: [
        { to: [0.005, 0.01] },
        { to: [0.005, 0.02] },
        { to: [-0.005, 0.02] },
      ],
      close: true,
    },
    distance: 0.02,
  });
  a.join(b);
  const p = runFinish(cad, "fin", a, {
    clamp: true,
    rules: [{ chamfer: 0.0006, edges: "outer" }],
  });
  const rep = finishReport(p)!;
  assert.ok(rep.done.length > 0);
  for (const x of rep.refused) assert.doesNotMatch(x.why, /0\.000 m|^$/);
  p.dispose();
});

test("a feature off its face never advises a size of zero", () => {
  const p = slab();
  assert.throws(
    () =>
      applyFeature(cad, p, "x", "pocket", {
        face: "host:cap.end",
        outline: { rect: [0.01, 0.01] },
        depth: 0.002,
        at: [{ rel: "offset_from", face: "host:cap.end", by: [0.06, 0] }],
      }),
    (e: Error) =>
      !/0\.000 x 0\.000/.test(e.message) &&
      /move it onto the face|at most|move its centre/.test(e.message),
  );
});
