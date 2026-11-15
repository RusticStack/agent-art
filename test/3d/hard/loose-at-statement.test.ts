// A vertex left loose is named at the statement that made it: repaired there when setting the
// tolerances again from the geometry tightens it (a note), refused there when it does not (the
// body stays as it was). A stand-in library reports the loose vertex on the pocket's result only,
// as the library does where it bridges a gap (a line meeting an arc that is not tangent).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Cad, ShapeRef } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { assemblyDoc, rect } from "./assembly-bodies.ts";

const real = await loadCad();

/** The library, but a shape with more than 6 faces reports a vertex `loose` m loose until repaired. */
function standIn(loose: number, repairs: boolean): Cad {
  const fixed = new Set<number>();
  return {
    ...real,
    tolerance(shape: ShapeRef) {
      const t = real.tolerance(shape);
      const many = real.faces(shape).length > 6;
      return many && !fixed.has(real.hash(shape))
        ? {
            ...t,
            vertex: loose,
            at: [0.015, 0.02, -0.04] as [number, number, number],
          }
        : t;
    },
    updateTolerances(shape: ShapeRef) {
      real.updateTolerances(shape);
      if (repairs) fixed.add(real.hash(shape));
    },
  };
}

const steps = [
  {
    id: "plate",
    kind: "profile",
    params: { plane: "left", width: 0.03, outline: rect(0, 0, 0.1, 0.04) },
  },
  {
    id: "dent",
    kind: "pocket",
    inputs: ["plate"],
    params: {
      face: "plate:side_left",
      outline: { rect: [0.01, 0.01] },
      depth: 0.002,
      symmetry: "none",
      at: [{ rel: "offset_from", point: [0.015, 0.02, -0.04], by: [0, 0] }],
    },
  },
];

test("a loose vertex the repair tightens: kept, the statement named in a note", async () => {
  const b = new HardBuilder(standIn(0.0008, true));
  const r = await b.build(assemblyDoc(steps));
  const lines = buildReply(r);
  assert.ok(r.ok, lines.join("\n"));
  assert.ok(
    r.notes.some((n) =>
      /"dent" \(pocket\) left a vertex 0\.8 ?mm loose at \(0\.0150, 0\.0200, -0\.0400\) m; repaired/.test(
        n,
      ),
    ),
    r.notes.join("\n"),
  );
  assert.ok(r.results.get("dent") instanceof Part);
});

test("a loose vertex the repair cannot tighten: refused at its statement, the body kept as it was", async () => {
  const b = new HardBuilder(standIn(0.0008, false));
  const r = await b.build(assemblyDoc(steps));
  const x = r.refusals.find((q) => q.id === "dent");
  assert.ok(x && x.code === "part.loose", JSON.stringify(r.refusals));
  assert.match(
    x!.cause,
    /pocket "dent" leaves a vertex 0\.8 ?mm loose at \(0\.0150, 0\.0200, -0\.0400\) m/,
  );
  assert.match(x!.fix, /tangent/);
  // the body as it was: the plate
  const p = r.results.get("dent") as Part;
  assert.equal(p.measure().faces, 6);
});

test("a vertex a little loose that the repair cannot tighten: kept with a warning", async () => {
  const b = new HardBuilder(standIn(0.0003, false));
  const r = await b.build(assemblyDoc(steps));
  assert.ok(r.ok);
  assert.ok(
    r.notes.some((n) =>
      /^warning: "dent" \(pocket\) leaves a vertex 0\.3 ?mm loose/.test(n),
    ),
    r.notes.join("\n"),
  );
});
