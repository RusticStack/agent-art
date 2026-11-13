// A part per constructor (extrude, revolve, loft, sweep, shell) with every face named; measures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { rect } from "./exact-cases.ts";

const cad = await loadCad();
const allNamed = (p: Part) => {
  assert.equal(p.unnamedCount, 0, p.names().join(", "));
  assert.ok(p.measure().closed);
};

test("extrude: sides by segment name, two caps, both ways, measures in metres", () => {
  const p = Part.extrude(cad, {
    id: "block",
    section: {
      plane: "front",
      start: [0, 0],
      segments: [
        { to: [0.1, 0], name: "base" },
        { to: [0.1, 0.05] },
        { to: [0, 0.05], name: "top" },
        { to: [0, 0] },
      ],
    },
    distance: [0.01, 0.02],
  });
  allNamed(p);
  assert.deepEqual(p.names().sort(), [
    "block:cap.end",
    "block:cap.start",
    "block:side.1",
    "block:side.3",
    "block:side.base",
    "block:side.top",
  ]);
  const m = p.measure();
  assert.ok(Math.abs(m.volume - 0.1 * 0.05 * 0.03) < 1e-12);
  assert.ok(
    Math.abs(m.bounds.min[2] + 0.01) < 1e-9 &&
      Math.abs(m.bounds.max[2] - 0.02) < 1e-9,
  );
  const top = p.faceMeasure("block:side.top");
  assert.equal(top.planar, true);
  assert.deepEqual(
    top.normal.map((v) => Math.round(v) + 0),
    [0, 1, 0],
  );
  assert.ok(Math.abs(top.area - 0.1 * 0.03) < 1e-12);
  const e = p.edges({ between: ["block:side.top", "block:cap.end"] }).items;
  assert.equal(e.length, 1);
  assert.equal(e[0].kind, "line");
  assert.ok(Math.abs(p.edgeMeasure(e[0].name).length - 0.1) < 1e-9);
  p.dispose();
});

test("extrude with draft narrows the far end; sides keep segment names", () => {
  const p = Part.extrude(cad, {
    id: "boss",
    section: { ...rect(0, 0, 0.04, 0.04), plane: "top" },
    distance: 0.02,
    draft: 10,
  });
  allNamed(p);
  assert.equal(p.faces({ role: "side.*" }).items.length, 4);
  const end = p.faceMeasure("boss:cap.end");
  assert.ok(end.area < 0.04 * 0.04 - 1e-6, `top area ${end.area}`);
  p.dispose();
});

test("revolve: a turned part, its arc edges have radii", () => {
  const p = Part.revolve(cad, {
    id: "knob",
    section: {
      plane: "front",
      start: [0, 0],
      segments: [
        { to: [0.02, 0], name: "base" },
        { to: [0.02, 0.01], name: "rim" },
        { to: [0.012, 0.018], radius: 0.01, name: "shoulder" },
        { to: [0, 0.018], name: "crown" },
        { to: [0, 0], name: "axis" },
      ],
    },
    axis: "y",
  });
  allNamed(p);
  for (const n of [
    "knob:side.base",
    "knob:side.rim",
    "knob:side.shoulder",
    "knob:side.crown",
  ])
    assert.ok(p.names().includes(n), `${n} in ${p.names()}`);
  const rimEdges = p.edges({ of: "knob:side.rim", kind: "arc" }).items;
  assert.ok(rimEdges.length >= 1);
  assert.ok(rimEdges.some((e) => Math.abs((e.radius ?? 0) - 0.02) < 1e-6));
  // a part turn has caps
  const half = Part.revolve(cad, {
    id: "half",
    section: { ...rect(0.03, 0, 0.01, 0.01), plane: "front" },
    axis: "y",
    angle: 90,
  });
  allNamed(half);
  assert.ok(
    half.names().includes("half:cap.start") &&
      half.names().includes("half:cap.end"),
  );
  p.dispose();
  half.dispose();
});

test("loft: sections of different shape, sides after the first section", () => {
  const p = Part.loft(cad, {
    id: "nose",
    sections: [
      {
        ...rect(0, 0, 0.1, 0.06),
        plane: "front",
        corners: [
          { at: "0", fillet: 0.01 },
          { at: "1", fillet: 0.01 },
          { at: "2", fillet: 0.01 },
          { at: "3", fillet: 0.01 },
        ],
      },
      { ...rect(0, 0.005, 0.06, 0.04), plane: "front", at: 0.1 },
      { circle: { center: [0, 0.01], radius: 0.012 }, plane: "front", at: 0.2 },
    ],
  });
  allNamed(p);
  assert.ok(p.faces({ role: "side.*" }).items.length >= 4);
  assert.ok(
    p.names().includes("nose:cap.start") && p.names().includes("nose:cap.end"),
  );
  p.dispose();
});

test("sweep: a section along lines and an arc", () => {
  const p = Part.sweep(cad, {
    id: "bar",
    section: rect(0, 0, 0.01, 0.006),
    path: {
      start: [0, 0, 0],
      segments: [
        { to: [0, 0, 0.1] },
        { to: [0.05, 0, 0.15], through: [0.0146, 0, 0.1354] },
        { to: [0.15, 0, 0.15] },
      ],
    },
  });
  allNamed(p);
  assert.ok(
    p.names().includes("bar:cap.start") && p.names().includes("bar:cap.end"),
  );
  assert.equal(
    new Set(p.faces({ role: "side.*" }).items.map((f) => f.base)).size,
    4,
  );
  p.dispose();
});

test("shell: hollow with one open face; inner walls named after their outer faces", () => {
  const p = Part.extrude(cad, {
    id: "box",
    section: { ...rect(0, 0, 0.1, 0.06), plane: "top" },
    distance: 0.05,
  });
  const v0 = p.measure().volume;
  p.shell({ id: "hollow", thickness: 0.003, open: ["box:cap.end"] });
  allNamed(p);
  assert.ok(!p.names().includes("box:cap.end"));
  const inner = p.faces({ role: "inner*" }).items;
  assert.equal(inner.length, 5, p.names().join(", "));
  assert.ok(inner.some((f) => f.name === "hollow:inner[box:cap.start]"));
  assert.ok(p.measure().volume < v0 / 2);
  p.dispose();
});

test("shell of a lofted body: every inner wall named after its outer face; a shell the library cannot hollow is refused", () => {
  const round = (cx: number, cy: number, w: number, h: number, at: number) => ({
    ...rect(cx, cy, w, h),
    plane: "front" as const,
    at,
    corners: ["0", "1", "2", "3"].map((c) => ({ at: c, fillet: 0.012 })),
  });
  const pod = Part.loft(cad, {
    id: "pod",
    sections: [
      round(0, 0, 0.12, 0.07, 0),
      round(0, 0.005, 0.09, 0.06, 0.12),
      round(0, 0.01, 0.05, 0.045, 0.24),
    ],
  });
  const v0 = pod.measure().volume;
  pod.shell({ id: "hollow", thickness: 0.003, open: ["pod:cap.start"] });
  allNamed(pod);
  assert.ok(pod.measure().volume < v0 / 3);
  const outer = pod.faces({ op: "pod" }).items.map((f) => f.name);
  const inner = pod.faces({ role: "inner*" }).items.map((f) => f.name);
  for (const n of outer)
    assert.ok(
      inner.includes(`hollow:inner[${n}]`),
      `${n}: inner ${inner.join(", ")}`,
    );
  pod.dispose();
  // sections with different segment counts: the library returns a solid that is not hollow
  const odd = Part.loft(cad, {
    id: "odd",
    sections: [
      round(0, 0, 0.12, 0.07, 0),
      { ...rect(0, 0.005, 0.09, 0.06), plane: "front", at: 0.12 },
      {
        circle: { center: [0, 0.01], radius: 0.022 },
        plane: "front",
        at: 0.24,
      },
    ],
  });
  assert.throws(
    () =>
      odd.shell({ id: "hollow", thickness: 0.003, open: ["odd:cap.start"] }),
    (e: Error) => /Shell "hollow".*failed/.test(e.message),
  );
  assert.equal(
    odd.faces({ op: "hollow" }).items.length,
    0,
    "the part is left as it was",
  );
  odd.dispose();
});
