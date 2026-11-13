// Public kernel calls used by the hard-surface kinds: rename in place (merges allowed), a point
// stepped onto a named face, per-edge finish limits by name, a finish set with a size per edge
// and named new faces, edge queries by name lists, a compound tool of disjoint solids, and an
// outline with holes extruded in either drawing direction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const rect = (w: number, h: number, cx = 0, cy = 0) => ({
  start: [cx - w / 2, cy - h / 2] as [number, number],
  segments: [
    { to: [cx + w / 2, cy - h / 2] as [number, number] },
    { to: [cx + w / 2, cy + h / 2] as [number, number] },
    { to: [cx - w / 2, cy + h / 2] as [number, number] },
  ],
  close: true,
});
const box = (id = "b", w = 0.04, h = 0.02, d = 0.03, cx = 0) =>
  Part.extrude(cad, {
    id,
    section: { ...rect(w, h, cx), plane: "front" },
    distance: d,
  });

test("rename in place: function and map forms, clash refused unless merge", () => {
  const p = box();
  p.rename((f) => (f.role === "cap.end" ? "front" : null));
  assert.ok(p.names().includes("b:front"));
  assert.ok(!p.names().includes("b:cap.end"));
  assert.throws(
    () => p.rename({ "b:front": "cap.start" }),
    (e) => isKernelError(e, "rename.clash"),
  );
  p.rename({ "b:front": "cap.start" }, { merge: true });
  assert.deepEqual(
    p
      .names()
      .filter((n) => n.startsWith("b:cap.start"))
      .sort(),
    ["b:cap.start#0", "b:cap.start#1"],
  );
  assert.equal(p.log.length, 1, "an in-place rename adds no log entry");
  p.dispose();
});

test("onFace: a point off the face steps onto it; the normal is the face's", () => {
  const p = box();
  const on = p.onFace("b:cap.end", [0.001, 0.002, 0.0302], [0, 0, 1])!;
  assert.ok(Math.abs(on.point[2] - 0.03) < 1e-9, `z ${on.point[2]}`);
  assert.deepEqual(
    on.normal.map((v) => Math.round(v * 1e6) / 1e6),
    [0, 0, 1],
  );
  assert.equal(p.onFace("b:nothing", [0, 0, 0], [0, 0, 1]), null);
  p.dispose();
});

test("limits and finishSet: per-edge sizes, names <id>:<kind>.<edge>, corners, refusals", () => {
  const p = box();
  const top = p.edges({ of: "b:side.1" }).items.map((e) => e.name);
  assert.equal(top.length, 4);
  const lim = p.limits(top);
  assert.equal(lim.length, 4);
  for (const l of lim)
    assert.ok(l.allows > 0.009 && l.allows < 0.031, `${l.allows}`);
  assert.throws(
    () => p.limits(["b:nope|b:side.1"]),
    (e) =>
      isKernelError(e, "query.name") && /nearest/.test((e as Error).message),
  );
  const ok = p.finishSet(
    "chamfer",
    "fin",
    top.map((edge, k) => ({ edge, size: k === 0 ? 0.002 : 0.001 })),
  );
  assert.equal(ok, true);
  const made = p.names().filter((n) => n.startsWith("fin:"));
  for (const e of top) assert.ok(made.includes(`fin:chamfer.${e}`), e);
  assert.ok(p.measure().closed);
  assert.equal(p.log.at(-1)!.kind, "chamfer");
  assert.throws(
    () => p.finishSet("fillet", "x", [{ edge: top[0], size: 0.001 }]),
    (e) => isKernelError(e, "query.name"),
    "an edge the chamfer removed",
  );
  assert.throws(
    () => p.finishSet("fillet", "x", []),
    (e) => isKernelError(e, "finish.none"),
  );
  p.dispose();
});

test("edge query by name list and by face list", () => {
  const p = box();
  const all = p.edges().items.map((e) => e.name);
  assert.deepEqual(
    p.edges({ names: all.slice(0, 3) }).items.map((e) => e.name),
    all.slice(0, 3),
  );
  const onTwo = p.edges({ faces: ["b:cap.start", "b:cap.end"] }).items;
  assert.equal(onTwo.length, 8);
  p.dispose();
});

test("compound: disjoint tools become one tool, cut once, names kept", () => {
  const body = box("b", 0.1, 0.02, 0.03);
  const tools = [-0.03, 0, 0.03].map((x, i) =>
    Part.extrude(cad, {
      id: `h${i}`,
      section: {
        circle: { center: [x, 0], radius: 0.004 },
        plane: "front",
        at: -0.01,
      },
      distance: 0.05,
    }),
  );
  const t = Part.compound(tools);
  assert.equal(t.measure().solids, 3);
  body.cut(t);
  const m = body.measure();
  assert.ok(m.closed && m.solids === 1);
  for (const i of [0, 1, 2])
    assert.ok(
      body.names().some((n) => n.startsWith(`h${i}:wall`)),
      `h${i}`,
    );
  assert.throws(
    () => Part.compound([]),
    (e) => isKernelError(e, "query.empty"),
  );
  body.dispose();
});

test("outline with holes: circle in circle, circle in rect, rect drawn either way", () => {
  const cases = [
    {
      circle: { center: [0, 0], radius: 0.01 },
      holes: [{ circle: { center: [0, 0], radius: 0.006 } }],
    },
    {
      ...rect(0.02, 0.02),
      holes: [{ circle: { center: [0.002, 0], radius: 0.004 } }],
    },
    { ...rect(0.02, 0.02), holes: [rect(0.008, 0.008)] },
  ];
  const vols = [
    Math.PI * (0.01 ** 2 - 0.006 ** 2) * 0.02,
    (0.0004 - Math.PI * 0.004 ** 2) * 0.02,
    (0.0004 - 0.000064) * 0.02,
  ];
  cases.forEach((sec, i) => {
    const p = Part.extrude(cad, {
      id: "r",
      section: sec as never,
      distance: 0.02,
    });
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1, `case ${i}`);
    assert.ok(Math.abs(m.volume - vols[i]) < 1e-10, `case ${i}: ${m.volume}`);
    assert.ok(
      p.names().includes("r:side.hole0") ||
        p.names().includes("r:side.hole0.close"),
    );
    assert.equal(p.unnamedCount, 0);
    p.dispose();
  });
});
