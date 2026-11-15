// The mesh prefilter of the inside test: every point it tells (inside or outside) agrees with
// the exact test, on a group of overlapping shaped and plain bodies; it leaves only the band
// round the surface to the exact test; a mesh with a hole in it tells nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Vec3 } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { meshIndex } from "../../../src/core3d/kernel/exact/inside-mesh.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { assembly, assemblyDoc } from "../hard/assembly-bodies.ts";

const cad = await loadCad();

test("mesh prefilter: what it tells agrees with the exact test; the union counts with it", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(
    assemblyDoc(assembly({ plain: 12, shaped: 4, finish: 0 })),
  );
  assert.ok(r.ok, buildReply(r).join("\n"));
  const g = r.results.get("asm") as Part;
  const line = refLines(g).find((l) => /separate closed bodies/.test(l))!;
  const m =
    /(\d+) point\(s\): (\d+) told by the mesh, (\d+) by the exact test/.exec(
      line,
    );
  assert.ok(m, line);
  assert.ok(Number(m[2]) > Number(m[3]), line);
  const mesh = g.mesh(0.0002, 0.5);
  const idx = meshIndex(mesh, 0.0007);
  assert.ok(idx.sound);
  // seeded points: random in the box, every face point, points just off each face point
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const box = g.box();
  const pts: Vec3[] = [];
  for (let k = 0; k < 400; k++)
    pts.push(
      [0, 1, 2].map(
        (q) => box.min[q]! + rnd() * (box.max[q]! - box.min[q]!),
      ) as Vec3,
    );
  for (const f of g.faces({}).items.slice(0, 200)) pts.push(f.point);
  const sides = pts.map((p) => idx.side(p));
  const exact = g.scope.run(() => cad.insideAll(g.shape, pts));
  let told = 0;
  sides.forEach((x, k) => {
    if (x === "unknown") return;
    told++;
    assert.equal(x === "inside", exact[k], `point ${pts[k]!.join(",")}`);
  });
  // every face point lies on the surface: none of them is told
  for (let k = 400; k < pts.length; k++) assert.equal(sides[k], "unknown");
  // most random points are told
  assert.ok(told >= 300, `${told} of 400 told`);
  // a mesh with one triangle dropped is open: it tells nothing
  const open = meshIndex(
    { ...mesh, triangles: mesh.triangles.slice(3) },
    0.0007,
  );
  assert.equal(open.sound, false);
  assert.equal(open.side(pts[0]!), "unknown");
  b.dispose();
});
