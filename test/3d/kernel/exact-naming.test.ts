// Names through cut, join, intersect, chamfer and fillet; piece indices; seeded random cuts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { buildCaseA, rect, rng } from "./exact-cases.ts";

const cad = await loadCad();

const plate = () =>
  Part.extrude(cad, {
    id: "plate",
    section: { ...rect(0.05, 0.025, 0.1, 0.05), plane: "front" },
    distance: 0.02,
  });
const groove = (x: number) =>
  Part.extrude(cad, {
    id: "groove",
    section: { ...rect(x, 0.025, 0.006, 0.07), plane: "front", at: -0.001 },
    distance: 0.006,
  });

test("case A through the interface: 40 cuts, every face named, walls and floors of each pocket", () => {
  const { part, cuts } = buildCaseA(cad);
  assert.equal(cuts, 40);
  assert.equal(part.unnamedCount, 0);
  const m = part.measure();
  assert.ok(m.closed);
  assert.equal(m.solids, 1);
  assert.ok(m.faces >= 150, `faces ${m.faces}`);
  assert.ok(part.names().includes("panel:floor"));
  assert.equal(part.faces({ op: "panel", role: "wall.*" }).items.length, 4);
  assert.ok(part.names().includes("hole3:floor"));
  assert.ok(part.faces({ op: "slot5", role: "wall.*" }).items.length >= 4);
  // the arc side keeps its segment number
  assert.equal(part.faceMeasure("body:side.7").planar, false);
  // every edge is named by two faces
  for (const e of part.edges().items)
    assert.match(e.name, /^[^|]+:[^|]+\|[^|]+:[^|]+$/);
  part.dispose();
});

test("a face split by a cut: one name, a piece index by position, stable when the cut moves", () => {
  const pieces = (x: number) => {
    const p = plate().cut(groove(x));
    const items = p.faces({ name: "plate:cap.start" }).items;
    const out = items.map((f) => ({
      name: f.name,
      x: f.centre[0],
      area: f.area,
    }));
    p.dispose();
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };
  const a = pieces(0.03);
  const b = pieces(0.0305);
  assert.deepEqual(
    a.map((f) => f.name),
    ["plate:cap.start#0", "plate:cap.start#1"],
  );
  assert.deepEqual(
    b.map((f) => f.name),
    a.map((f) => f.name),
  );
  // the same piece keeps the same index after the parameter patch
  for (let k = 0; k < 2; k++)
    assert.ok(Math.sign(a[k].x - 0.03) === Math.sign(b[k].x - 0.0305));
  // a query by the base name finds both pieces
  const p = plate().cut(groove(0.03));
  assert.equal(p.faces({ name: "plate:cap.start" }).items.length, 2);
  p.dispose();
});

test("join and intersect keep both parts' names", () => {
  const p = plate();
  p.join(
    Part.extrude(cad, {
      id: "lug",
      section: { ...rect(0.05, 0.06, 0.02, 0.03), plane: "front" },
      distance: 0.02,
    }),
  );
  assert.equal(p.unnamedCount, 0);
  assert.ok(p.names().some((n) => n.startsWith("lug:side")));
  assert.equal(p.measure().solids, 1);
  const q = plate();
  q.intersect(
    Part.revolve(cad, {
      id: "drum",
      section: { ...rect(0.03, 0.01, 0.06, 0.04), plane: "left", at: 0.05 },
      axis: "y",
    }),
  );
  assert.equal(q.unnamedCount, 0);
  assert.ok(q.names().some((n) => n.startsWith("drum:")));
  p.dispose();
  q.dispose();
});

test("chamfer and fillet name their faces after the edge; names survive a later cut", () => {
  const p = plate();
  p.chamfer({
    id: "ch",
    edges: { between: ["plate:side.*", "plate:cap.end"] },
    distance: 0.002,
  });
  assert.equal(p.unnamedCount, 0);
  const ch = p.faces({ op: "ch" }).items;
  assert.equal(ch.length, 4);
  assert.match(ch[0].role, /^chamfer\[plate:.+\|plate:.+\]$/);
  p.fillet({
    id: "fl",
    edges: { between: ["plate:side.0", "plate:side.1"] },
    radius: 0.003,
  });
  assert.equal(p.faces({ op: "fl" }).items.length, 1);
  p.cut(groove(0.05));
  assert.equal(p.unnamedCount, 0);
  assert.ok(p.faces({ op: "ch" }).items.length >= 4);
  p.dispose();
});

test("property: random cuts leave no unnamed face and a closed solid (seeds 11, 23, 37, 41, 59)", () => {
  for (const seed of [11, 23, 37, 41, 59]) {
    const r = rng(seed);
    const p = plate();
    for (let i = 0; i < 8; i++) {
      const kind = Math.floor(r() * 3);
      const x = 0.01 + r() * 0.08;
      const y = 0.01 + r() * 0.03;
      const id = `c${i}`;
      if (kind === 0)
        p.cut(
          Part.extrude(cad, {
            id,
            section: {
              circle: { center: [x, y], radius: 0.002 + r() * 0.004 },
              plane: "front",
              at: -0.001,
            },
            distance: 0.005 + r() * 0.03,
          }),
        );
      else if (kind === 1)
        p.cut(
          Part.extrude(cad, {
            id,
            section: {
              ...rect(x, y, 0.004 + r() * 0.02, 0.003 + r() * 0.01),
              plane: "front",
              at: 0.021,
            },
            distance: -(0.003 + r() * 0.01),
          }),
        );
      else
        p.cut(
          Part.extrude(cad, {
            id,
            section: {
              ...rect(x, -(0.01 + r() * 0.002), 0.005, 0.008),
              plane: "top",
              at: 0.06,
            },
            distance: -(0.012 + r() * 0.01),
          }),
        );
      assert.equal(p.unnamedCount, 0, `seed ${seed} cut ${i}`);
      assert.ok(p.measure().closed, `seed ${seed} cut ${i} closed`);
    }
    p.dispose();
  }
});
