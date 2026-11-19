// OPT11d: the CAD mesh does not depend on the store round trip. The library places the same
// vertices for a shape and for its bytes read back, but may split a face differently; the mesh
// sets every face's triangles by a fixed rule (cad.ts, `flipFace` and on). Covered: shapes meshed
// in memory, after one and after two round trips give the same arrays; the rule reaches the same
// triangles from any start (other diagonals, other triangle order, other corner order); flat
// quads take the shorter diagonal, exact ties the one through the first vertex.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadCad,
  flipFace,
  flipFaceUV,
  flipFaces3D,
  orderFaces,
  rankOf,
} from "../../../src/core3d/backends/cad.ts";
import type { ShapeRef } from "../../../src/core3d/backends/cad.ts";
import { buildCaseA } from "./cases.ts";

const cad = await loadCad();

const same = (a: ShapeRef, b: ShapeRef, tol: number, ang: number) => {
  const m = cad.mesh(a, tol, ang);
  const n = cad.mesh(b, tol, ang);
  assert.deepEqual(n.positions, m.positions);
  assert.deepEqual(n.triangles, m.triangles);
  assert.deepEqual(n.faceOfTriangle, m.faceOfTriangle);
};

function shapes(): [string, ShapeRef][] {
  const out: [string, ShapeRef][] = [];
  const { part } = buildCaseA(cad);
  part.chamfer({
    id: "rim",
    edges: { between: ["body:cap.end", "body:side.*"] },
    distance: 0.0008,
  });
  out.push(["case A chamfered", part.shape]);
  // a slanted prism: flat quads that are not rectangles
  const pts: [number, number, number][] = [
    [0, 0, 0],
    [0.031, 0.004, 0],
    [0.036, 0.027, 0],
    [0.012, 0.041, 0],
    [-0.008, 0.019, 0],
  ];
  const wire = cad.wire(
    pts.map((a, i) => ({ kind: "line", a, b: pts[(i + 1) % pts.length]! })),
  );
  const prism = cad.extrudeFace(cad.planarFace(wire, []), [0.006, 0.003, 0.05]);
  out.push(["slanted prism", prism.solid]);
  // a ring: a curved face with inside nodes, seams
  const disc = cad.planarFace(
    cad.wire([
      { kind: "line", a: [0.02, 0, 0], b: [0.03, 0, 0] },
      { kind: "line", a: [0.03, 0, 0], b: [0.03, 0, 0.01] },
      { kind: "line", a: [0.03, 0, 0.01], b: [0.02, 0, 0.01] },
      { kind: "line", a: [0.02, 0, 0.01], b: [0.02, 0, 0] },
    ]),
    [],
  );
  const ring = cad.revolveFace(disc, [0, 0, 0], [0, 0, 1], 2 * Math.PI);
  out.push(["ring", ring.solid]);
  out.push(["prism cut by ring", cad.cut(prism.solid, ring.solid).shape]);
  return out;
}

test("a shape meshes the same in memory, after one and after two round trips", () => {
  for (const [, s] of shapes()) {
    const once = cad.fromBytes(cad.toBytes(s));
    const twice = cad.fromBytes(cad.toBytes(once));
    for (const [tol, ang] of [
      [0.0002, 0.3],
      [0.0006, 0.7],
    ] as const) {
      same(s, once, tol, ang);
      same(s, twice, tol, ang);
    }
  }
});

/** A seeded shuffle of the triangles and of each triangle's corners (same winding). */
function shuffled(tri: Uint32Array, seed: number): Uint32Array {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows: number[][] = [];
  for (let i = 0; i < tri.length; i += 3) {
    const r = Math.floor(rnd() * 3);
    const t = [tri[i]!, tri[i + 1]!, tri[i + 2]!];
    rows.push([t[r]!, t[(r + 1) % 3]!, t[(r + 2) % 3]!]);
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  }
  return Uint32Array.from(rows.flat());
}

/** A square grid of k x k points in the plane z = 0 (every cell cocircular: all ties). */
function grid(k: number) {
  const pos: number[] = [];
  for (let j = 0; j < k; j++)
    for (let i = 0; i < k; i++) pos.push(i * 0.01, j * 0.01, 0);
  const id = (i: number, j: number) => j * k + i;
  // two starts: every cell split one way, or the other
  const a: number[] = [],
    b: number[] = [];
  for (let j = 0; j + 1 < k; j++)
    for (let i = 0; i + 1 < k; i++) {
      const p = id(i, j),
        q = id(i + 1, j),
        r = id(i + 1, j + 1),
        s = id(i, j + 1);
      a.push(p, q, r, p, r, s);
      b.push(p, q, s, q, r, s);
    }
  return {
    positions: Float64Array.from(pos),
    a: Uint32Array.from(a),
    b: Uint32Array.from(b),
  };
}

test("flips in space reach the same triangles from any start (ties broken by the first vertex)", () => {
  const { positions, a, b } = grid(6);
  const results = [a, b, shuffled(a, 3), shuffled(b, 11)].map((t0) => {
    const t = Uint32Array.from(t0);
    const g = [{ start: 0, count: t.length }];
    flipFaces3D(positions, t, g);
    orderFaces(positions, t, g);
    return t;
  });
  for (const r of results.slice(1)) assert.deepEqual(r, results[0]);
});

test("flips in parameters reach the same triangles from any start", () => {
  const { positions, a, b } = grid(6);
  const n = positions.length / 3;
  // nodes: x, y, z, u, v with u, v the plane coordinates (a ring-like stretch: u scaled)
  const nodes = new Float64Array(5 * n);
  for (let i = 0; i < n; i++) {
    nodes[i * 5] = positions[i * 3]!;
    nodes[i * 5 + 1] = positions[i * 3 + 1]!;
    nodes[i * 5 + 2] = positions[i * 3 + 2]!;
    nodes[i * 5 + 3] = positions[i * 3]! * 3;
    nodes[i * 5 + 4] = positions[i * 3 + 1]!;
  }
  const rank = rankOf(positions, 3);
  const results = [a, b, shuffled(a, 5), shuffled(b, 7)].map((t0) => {
    const t = Uint32Array.from(t0);
    assert.ok(flipFaceUV(t, 0, t.length, 0, nodes));
    orderFaces(positions, t, [{ start: 0, count: t.length }], rank);
    return t;
  });
  for (const r of results.slice(1)) assert.deepEqual(r, results[0]);
});

test("a flat quad takes its shorter diagonal; an exact tie the one through the first vertex", () => {
  // a kite: diagonal 0-2 is 0.03 long, 1-3 is 0.02
  const kite = Float64Array.from([
    0, 0, 0, 0.012, -0.01, 0, 0.03, 0, 0, 0.012, 0.01, 0,
  ]);
  for (const start of [
    [0, 1, 2, 0, 2, 3],
    [1, 2, 3, 1, 3, 0],
  ]) {
    const t = Uint32Array.from(start);
    flipFaces3D(kite, t, [{ start: 0, count: 6 }]);
    const edges = new Set<string>();
    for (let i = 0; i < 6; i += 3)
      for (let k = 0; k < 3; k++) {
        const x = t[i + k]!,
          y = t[i + ((k + 1) % 3)]!;
        edges.add(`${Math.min(x, y)}-${Math.max(x, y)}`);
      }
    assert.ok(edges.has("1-3") && !edges.has("0-2"));
  }
  // a square: a tie; vertex 0 comes first (x, then y), so 0-2
  const square = Float64Array.from([
    0, 0, 0, 0.01, 0, 0, 0.01, 0.01, 0, 0, 0.01, 0,
  ]);
  const t = Uint32Array.from([1, 2, 3, 1, 3, 0]);
  flipFaces3D(square, t, [{ start: 0, count: 6 }]);
  orderFaces(square, t, [{ start: 0, count: 6 }]);
  assert.deepEqual([...t], [0, 1, 2, 0, 2, 3]);
});

test("a face that is not an edge manifold is left as it is", () => {
  const t = Uint32Array.from([0, 1, 2, 0, 1, 3]);
  assert.equal(
    flipFace(t, 0, 6, 4, () => false),
    false,
  );
  assert.deepEqual([...t], [0, 1, 2, 0, 1, 3]);
});
