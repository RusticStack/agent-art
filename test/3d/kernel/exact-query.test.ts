// Queries on a part with over 60 faces (case A); chamfer size check (case B) through the interface.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { FinishError } from "../../../src/core3d/kernel/exact/part.ts";
import { DEPTH, PANEL, buildCaseA } from "./exact-cases.ts";

const cad = await loadCad();
const { part } = buildCaseA(cad);

test("the query part has at least 60 faces", () => {
  assert.ok(part.measure().faces >= 60);
});

test("faces by name, op, role, plane, direction, area, box", () => {
  assert.equal(part.faces({ name: "body:cap.end" }).items.length, 1);
  assert.equal(part.faces({ op: "hole*", role: "floor" }).items.length, 16);
  const back = part.faces({ inPlane: { plane: "front", at: DEPTH } }).items;
  assert.ok(back.some((f) => f.base === "body:cap.end"));
  assert.ok(back.every((f) => Math.abs(f.point[2] - DEPTH) < 1e-6));
  const up = part.faces({ facing: [0, 1, 0] }).items;
  assert.ok(up.length > 0 && up.every((f) => f.normal[1] > 0.999));
  const small = part.faces({ area: [0, 2e-5] }).items;
  assert.ok(small.length > 0 && small.every((f) => f.area <= 2e-5));
  const boxed = part.faces({
    inBox: { min: [0.1, 0.03, -0.01], max: [0.25, 0.07, 0.05] },
  }).items;
  assert.ok(boxed.some((f) => f.op.startsWith("vent")));
  for (const f of boxed)
    assert.ok(f.centre[0] >= 0.1 - 1e-6 && f.centre[0] <= 0.25 + 1e-6);
});

test("edges by name, between, plane, direction, length, box, kind, convexity, rim", () => {
  const all = part.edges().items;
  assert.ok(all.length > 300);
  const one = all[0];
  assert.equal(part.edges({ name: one.name }).items.length, 1);
  const rim = part.edges({ rimOf: "panel" }).items;
  assert.equal(rim.length, 4);
  for (const e of rim)
    assert.ok(
      e.faces.some((f) => f.startsWith("panel:")) &&
        e.faces.some((f) => !f.startsWith("panel:")),
    );
  const between = part.edges({
    between: ["panel:wall.*", "body:cap.start"],
  }).items;
  assert.equal(between.length, 4);
  const inFront = part.edges({ inPlane: { plane: "front" } }).items;
  assert.ok(inFront.every((e) => Math.abs(e.mid[2]) < 1e-6));
  const alongZ = part.edges({ along: [0, 0, 1] }).items;
  assert.ok(
    alongZ.length > 20 &&
      alongZ.every(
        (e) =>
          e.kind === "line" &&
          Math.abs(e.end[2] - e.start[2]) > 0.99 * e.length,
      ),
  );
  const long = part.edges({ length: [0.1, 1] }).items;
  assert.ok(long.every((e) => e.length >= 0.1));
  const arcs = part.edges({ kind: "arc", of: "hole0:*" }).items;
  assert.ok(
    arcs.length >= 2 &&
      arcs.every((e) => Math.abs((e.radius ?? 0) - 0.002) < 1e-6),
  );
  const box = part.edges({
    inBox: { min: [0, 0, -0.001], max: [0.02, 0.08, 0.041] },
  }).items;
  assert.ok(box.length > 0);
  // the rim of the recessed panel is concave inside and convex outside: rim edges are convex, floor edges concave
  const convex = part.edges({ rimOf: "panel", convexity: "convex" }).items;
  assert.equal(convex.length, 4);
  const floor = part.edges({
    between: ["panel:wall.*", "panel:floor"],
    convexity: "concave",
  }).items;
  assert.equal(floor.length, 4);
});

test("an empty query says what exists nearby", () => {
  const r = part.edges({ between: ["panel:wall.*", "body:cap.end"] });
  assert.equal(r.items.length, 0);
  assert.match(r.note, /No edge matches.*nearby: "panel:/);
  const f = part.faces({
    inBox: { min: [0.5, 0.5, 0.5], max: [0.6, 0.6, 0.6] },
  });
  assert.equal(f.items.length, 0);
  assert.match(f.note, /No face matches.*nearby: ".+" at \(.+\) m/);
});

test("case B: a chamfer too large for the pocket rim names the short edges and the value that works", () => {
  const facesBefore = part.measure().faces;
  let err: FinishError | null = null;
  try {
    part.chamfer({
      id: "rimChamfer",
      edges: { rimOf: "panel" },
      distance: 0.002,
    });
  } catch (e) {
    err = e as FinishError;
  }
  assert.ok(err instanceof FinishError, String(err));
  assert.doesNotMatch(err.message, /BRep_API|StdFail|not done|frozen/i);
  assert.equal(err.tooShort.length, 4);
  for (const e of err.tooShort) {
    assert.ok(Math.abs(e.allows - PANEL.depth) < 1e-6, `allows ${e.allows}`);
    assert.ok(Math.abs(e.at[2]) < 1e-9);
  }
  assert.match(
    err.place,
    /edge "panel:wall\.\d+\|body:cap\.start|edge "body:cap\.start\|panel:wall\.\d+/,
  );
  assert.ok(
    err.largestWorking !== null &&
      err.largestWorking < PANEL.depth &&
      err.largestWorking > PANEL.depth * 0.9,
  );
  assert.match(
    err.retry,
    /chamfer\(\{ id: "rimChamfer", edges: \{"rimOf":"panel"\}, distance: 0\.0014\d* \}\)/,
  );
  assert.equal(part.measure().faces, facesBefore, "the part is left as it was");
  // the retry works and names the chamfer faces
  part.chamfer({
    id: "rimChamfer",
    edges: { rimOf: "panel" },
    distance: err.largestWorking!,
  });
  assert.equal(part.unnamedCount, 0);
  assert.equal(part.faces({ op: "rimChamfer" }).items.length, 4);
});
