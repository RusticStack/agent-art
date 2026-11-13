import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addOps,
  createDoc,
  DocError,
  editLedger,
  moveOp,
  patchOps,
  removeItems,
  removeOps,
  rename,
  setJoints,
  setParts,
  setSection,
  validate,
} from "../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { recipe } from "./fixtures.ts";

const refused = (fn: () => unknown, re: RegExp, id?: string) =>
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof DocError, String(e));
    assert.match(e.message, re);
    if (id) assert.equal(e.id, id);
    return true;
  });

function small(): AssetDoc {
  let d = createDoc({
    name: "crate",
    solids: [{ name: "box", kind: "exact" }],
  }).doc;
  d = addOps(d, [
    {
      id: "body",
      kind: "extrude",
      solid: "box",
      stage: "form",
      params: { depth: 0.2 },
      names: [{ role: "cap.start", kind: "region" }],
    },
    {
      id: "slot",
      kind: "cut",
      solid: "box",
      stage: "features",
      inputs: ["body"],
    },
    {
      id: "rim",
      kind: "chamfer",
      solid: "box",
      stage: "finish",
      inputs: ["slot", "body:cap.start"],
      params: { edges: "chamfer[body:cap.start|slot:wall.0]" },
    },
  ]).doc;
  return d;
}

test("identity: name, format version, metres and axis convention are stated", () => {
  const d = createDoc({ name: "crate" }).doc;
  assert.equal(d.version, 1);
  assert.equal(d.units, "metres");
  assert.match(d.axes, /Y up/);
  assert.match(d.axes, /\+Z/);
  assert.deepEqual(
    [d.frozen, d.surface, d.rig, d.references],
    [null, null, null, null],
  );
});

test("validator: unknown input names the operation and the fix", () => {
  const d = structuredClone(small());
  d.ops[1]!.inputs = ["nothing"];
  refused(
    () => validate(d),
    /operation "slot" has unknown input "nothing"; use an earlier/,
    "slot",
  );
});

test("validator: duplicate id", () => {
  const d = structuredClone(small());
  d.ops[2]!.id = "slot";
  refused(() => validate(d), /"slot" is used twice.*rename one/, "slot");
});

test("validator: wrong stage order names the step and where to move it", () => {
  const d = structuredClone(small());
  d.ops[1]!.stage = "form";
  d.ops[0]!.stage = "features";
  refused(
    () => validate(d),
    /"slot" \(form\) comes after a features step.*move it before/,
    "slot",
  );
});

test("validator: cycle is named", () => {
  const d = structuredClone(small());
  d.ops[0]!.inputs = ["rim"];
  refused(
    () => validate(d),
    /cycle body -> rim -> slot -> body|cycle .*->/,
    "body",
  );
});

test("validator: ids refuse : [ ] | . and say the allowed characters", () => {
  for (const bad of ["a:b", "a.b", "a|b", "a[b]", "1a", ""])
    refused(
      () =>
        addOps(small(), [
          { id: bad, kind: "cut", solid: "box", stage: "features" },
        ]),
      /a letter, then letters, digits, _ or -/,
    );
});

test("stage rule: a feature added after a finish lands before the finish", () => {
  const r = addOps(small(), [
    {
      id: "hole",
      kind: "cut",
      solid: "box",
      stage: "features",
      inputs: ["body"],
    },
  ]);
  assert.deepEqual(
    r.doc.ops.map((o) => o.id),
    ["body", "slot", "hole", "rim"],
  );
  assert.equal(r.change.edit, "add");
  refused(
    () =>
      addOps(small(), [
        {
          id: "late",
          kind: "cut",
          solid: "box",
          stage: "features",
          after: "rim",
        },
      ]),
    /comes after a finish step/,
    "late",
  );
});

test("edits: patch many, remove with dependants refused, move within stage", () => {
  let d = small();
  const before = structuredClone(d);
  const p = patchOps(d, [
    { id: "body", params: { depth: 0.3 } },
    { id: "rim", params: { size: 0.002 } },
  ]);
  assert.deepEqual(before, d, "input document unchanged");
  assert.equal(p.doc.ops[0]!.params["depth"], 0.3);
  assert.match(p.change.text, /body depth=0.3/);
  refused(
    () => patchOps(d, [{ id: "nope", params: {} }]),
    /no such operation/,
    "nope",
  );
  refused(() => removeOps(d, ["slot"]), /"rim" uses slot.*same call/, "rim");
  assert.deepEqual(
    removeOps(d, ["slot", "rim"]).doc.ops.map((o) => o.id),
    ["body"],
  );
  d = addOps(d, [
    {
      id: "hole",
      kind: "cut",
      solid: "box",
      stage: "features",
      inputs: ["body"],
    },
  ]).doc;
  assert.deepEqual(
    moveOp(d, "hole", { before: "slot" }).doc.ops.map((o) => o.id),
    ["body", "hole", "slot", "rim"],
  );
  refused(
    () => moveOp(d, "hole", { after: "rim" }),
    /only within its own solid and stage/,
    "hole",
  );
});

test("rename: references in inputs and params follow", () => {
  const r = rename(small(), "body", "hull");
  const rim = r.doc.ops.find((o) => o.id === "rim")!;
  assert.deepEqual(rim.inputs, ["slot", "hull:cap.start"]);
  assert.equal(rim.params["edges"], "chamfer[hull:cap.start|slot:wall.0]");
  const r2 = rename(small(), "body:cap.start", "body:cap.front");
  assert.deepEqual(r2.doc.ops[2]!.inputs, ["slot", "body:cap.front"]);
  assert.equal(r2.doc.ops[0]!.names[0]!.role, "cap.front");
  refused(
    () => rename(small(), "body", "slot"),
    /"slot" is already an operation id/,
  );
});

test("parts, joints, ledger and open sections are data with checks", () => {
  let d = small();
  d = setParts(d, [
    {
      name: "mag",
      asset: "magazine",
      placement: { position: [0, -0.05, 0.1] },
    },
  ]).doc;
  d = setJoints(d, [
    {
      name: "magSlide",
      kind: "slide",
      a: "box",
      b: "mag",
      axis: { origin: [0, 0, 0], direction: [0, -1, 0] },
      limits: [0, 0.12],
    },
  ]).doc;
  refused(
    () =>
      setJoints(d, [
        {
          name: "h",
          kind: "hinge",
          a: "box",
          b: "mag",
          axis: { origin: [0, 0, 0], direction: [1, 0, 0] },
        },
      ]),
    /needs limits/,
    "h",
  );
  refused(
    () =>
      setJoints(d, [
        {
          name: "h",
          kind: "hinge",
          a: "box",
          b: "door",
          axis: { origin: [0, 0, 0], direction: [1, 0, 0] },
          limits: [0, 90],
        },
      ]),
    /"door", which is no solid or part/,
  );
  refused(() => removeItems(d, { parts: ["mag"] }), /joint "magSlide" uses it/);
  assert.equal(
    removeItems(d, { parts: ["mag"], joints: ["magSlide"] }).doc.parts.length,
    0,
  );
  d = editLedger(d, "left", {
    entries: [
      { name: "grip", state: "not built" },
      { name: "rail", state: "off", off: { by: 0.004, where: "box:top" } },
    ],
  }).doc;
  d = editLedger(d, "left", {
    entries: [{ name: "grip", state: "built" }],
  }).doc;
  assert.deepEqual(
    d.ledger["left"]!.map((e) => e.state),
    ["built", "off"],
  );
  refused(
    () => editLedger(d, "left", { entries: [{ name: "x", state: "off" }] }),
    /give off/,
  );
  d = setSection(d, "rig", { bones: [] }).doc;
  assert.deepEqual(d.rig, { bones: [] });
});

test("a recipe of 200 operations in three solids is valid", () => {
  const d = recipe(200);
  assert.equal(d.ops.length, 200);
  assert.equal(validate(d), d);
});
