// A vertex whose tolerance spans millimetres. The library reports such a solid valid, but its
// tolerance sphere swallows what touches it: a part that touches the solid there is left as a
// separate piece by the one-call join. On the compact weapon a 0.6 mm chamfer on the grip left
// a vertex 39 mm loose and the 56 finished parts joined into 18 pieces (two parts suffice: the
// grip and the frame it touches). Generated here by a fuzzy join across a 1.5 mm gap, which
// leaves a valid solid with a vertex 3 mm loose. Covered: the reproduction, the join's refusal
// naming the loose part and the parts apart, the finish refusing a loose result, the guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Cad, ShapeRef } from "../../../src/core3d/backends/cad.ts";
import { KernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import {
  Part,
  joinGuard,
  looseLimit,
} from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const box = (
  id: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  d: number,
) =>
  Part.extrude(cad, {
    id,
    section: {
      plane: "front",
      start: [x0, y0],
      segments: [
        { to: [x1, y0] },
        { to: [x1, y1] },
        { to: [x0, y1] },
        { to: [x0, y0] },
      ],
    },
    distance: d,
  });
/** A part holding `shape` (unnamed faces). */
const partOf = (id: string, shape: ShapeRef) =>
  Part.unpack(cad, {
    id,
    bytes: cad.toBytes(shape),
    names: cad.faces(shape).map(() => null),
    fine: [],
    log: [],
  });
const GAP = 0.0015;
/** Two blocks joined across a 1.5 mm gap by a fuzzy join: valid, one vertex 3 mm loose. */
function looseSolid(): ShapeRef {
  const a = box("a", 0, 0, 0.02, 0.01, 0.01);
  const b = box("b", 0.02 + GAP, 0.002, 0.03, 0.008, 0.01);
  return cad.fuseMany([a.shape, b.shape], { fuzzy: GAP * 1.2 }).shape;
}

test("a part touching a solid with a loose vertex is left apart by the one-call join", () => {
  const sc = cad.scope();
  sc.run(() => {
    const loose = looseSolid();
    assert.ok(cad.isValid(loose) && cad.solidCount(loose) === 1);
    const t = cad.tolerance(loose);
    assert.ok(t.vertex > 0.002, `vertex tolerance ${t.vertex} m`);
    // a block standing on the loose solid's top, next to the loose vertex
    const c = box("c", 0.02, 0.01, 0.024, 0.012, 0.012);
    assert.ok(cad.distance(loose, c.shape) <= 1e-6);
    for (const o of [undefined, { fuzzy: 1e-7 }]) {
      const r = cad.fuseMany([loose, c.shape], o);
      assert.equal(cad.solidCount(r.shape), 2, `fuzzy ${o?.fuzzy ?? 0}`);
    }
    // the part-level join refuses it, naming the part apart and the loose one
    const p = partOf("body", loose);
    assert.throws(
      () => p.joinMany([c]),
      (e: unknown) =>
        e instanceof KernelError &&
        e.code === "boolean.pieces" &&
        /Apart from the largest piece: "c"/.test(e.message) &&
        /"body" has a vertex 3\.\d\d mm loose/.test(e.message),
    );
  });
  sc.free();
});

test("a finish whose result has a loose vertex is refused; the same finish without it is taken", () => {
  const p = box("blk", 0, 0, 0.03, 0.02, 0.01);
  const edge = p.edges({}).items[0]!.name;
  const v0 = p.measure().volume;
  // a stand-in library: its chamfer bridges a 1.5 mm gap to a block beside the part, as the
  // library's chamfer did at a corner it could not close
  const stand: Cad = {
    ...cad,
    chamfer(body, edges, d) {
      const r = cad.chamfer(body, edges, d);
      const side = box("side", 0.03 + GAP, 0.005, 0.04, 0.015, 0.01);
      return {
        shape: cad.fuseMany([r.shape, side.shape], { fuzzy: GAP * 1.2 }).shape,
        history: r.history,
      };
    },
  };
  const loose = p.copy();
  assert.equal(
    loose.finishSet("chamfer", "fin", [{ edge, size: 0.0006 }], {
      cad: stand,
    }),
    false,
  );
  assert.ok(Math.abs(loose.measure().volume - v0) < 1e-15);
  const fine = p.copy();
  assert.equal(
    fine.finishSet("chamfer", "fin", [{ edge, size: 0.0006 }]),
    true,
  );
  assert.ok(cad.tolerance(fine.shape).vertex <= looseLimit(0.0006));
});

test("the join guard: volume between the largest part and the sum, faces, loose vertices", () => {
  const sc = cad.scope();
  sc.run(() => {
    const a = box("a", 0, 0, 0.02, 0.01, 0.01);
    const b = box("b", 0.01, 0, 0.03, 0.01, 0.01);
    const good = cad.fuseMany([a.shape, b.shape]).shape;
    assert.equal(joinGuard(cad, good, [a.shape, b.shape]), "");
    // a result larger than both parts together
    const big = box("big", 0, 0, 0.05, 0.02, 0.01);
    assert.match(
      joinGuard(cad, big.shape, [a.shape, b.shape]),
      /volume .* outside/,
    );
    // a result smaller than its largest part
    const small = box("small", 0, 0, 0.01, 0.01, 0.01);
    assert.match(
      joinGuard(cad, small.shape, [a.shape, b.shape]),
      /volume .* outside/,
    );
    // a result with a vertex 3 mm loose from parts with none
    assert.match(
      joinGuard(cad, looseSolid(), [a.shape, b.shape]),
      /vertex 3\.\d+ mm loose/,
    );
  });
  sc.free();
});
