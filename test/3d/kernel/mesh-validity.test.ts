// Mesh kernel validity: one mesh made bad on purpose per fault; the report names region and place.
// Old case M12 (open shells, interpenetration, floating pieces) is covered here.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  box,
  checkMesh,
  makeMesh,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/index.ts";

const join = (a: RegionMesh, b: RegionMesh): RegionMesh => {
  const off = a.positions.length / 3;
  return makeMesh({
    positions: [...a.positions, ...b.positions],
    triangles: [...a.triangles, ...[...b.triangles].map((v) => v + off)],
    region: [...a.region, ...[...b.region].map((r) => r + a.regions.length)],
    regionNames: [...a.regions, ...b.regions].map((r) => r.name),
  });
};

test("a clean box is valid", () => {
  const r = checkMesh(box("b", [0, 0, 0], [1, 1, 1]));
  assert.ok(r.ok, r.message);
  assert.equal(r.pieces, 1);
});

test("open: a missing triangle is a hole, named by region and place", () => {
  const b = box("b", [0, 0, 0], [1, 1, 1]);
  const m = makeMesh({
    ...b,
    triangles: [...b.triangles].slice(3),
    region: [...b.region].slice(1),
    regionNames: b.regions.map((r) => r.name),
  });
  const r = checkMesh(m);
  assert.ok(!r.ok);
  assert.ok(r.counts.open > 0);
  const f = r.faults.find((x) => x.kind === "open")!;
  assert.ok(f.region.startsWith("b:side."));
  assert.ok(f.at.every((c) => c >= 0 && c <= 1));
  assert.match(r.message, /m:/);
});

test("self-intersection: two boxes pushed into each other without a union (old case M12 interpenetration)", () => {
  const r = checkMesh(
    join(
      box("a", [0, 0, 0], [1, 1, 1]),
      box("c", [0.5, 0.3, 0.6], [1.5, 1.4, 1.7]),
    ),
    { pieces: 2 },
  );
  assert.ok(r.counts["self-intersection"] > 0, r.message);
  const f = r.faults.find((x) => x.kind === "self-intersection")!;
  assert.ok(
    f.at.every((c) => c >= 0.29 && c <= 1.01),
    `at ${f.at}`,
  );
});

test("floating: a separate small piece is reported at its place", () => {
  const r = checkMesh(
    join(
      box("a", [0, 0, 0], [1, 1, 1]),
      box("bit", [3, 0, 0], [3.1, 0.1, 0.1]),
    ),
  );
  assert.equal(r.counts.floating, 1);
  const f = r.faults.find((x) => x.kind === "floating")!;
  assert.ok(f.region.startsWith("bit:"));
  assert.deepEqual(
    f.at.map((c) => Math.round(c * 100) / 100),
    [3.05, 0.05, 0.05],
  );
  assert.ok(
    checkMesh(
      join(
        box("a", [0, 0, 0], [1, 1, 1]),
        box("bit", [3, 0, 0], [3.1, 0.1, 0.1]),
      ),
      { pieces: 2 },
    ).ok,
  );
});

test("zero-area: a degenerate triangle is reported", () => {
  const b = box("b", [0, 0, 0], [1, 1, 1]);
  const m = makeMesh({
    positions: [...b.positions, 0.5, 0, 0],
    triangles: [...b.triangles, 0, 8, 1],
    region: [...b.region, 2],
    regionNames: b.regions.map((r) => r.name),
  });
  const r = checkMesh(m);
  assert.ok(r.counts["zero-area"] >= 1, r.message);
  assert.deepEqual(
    r.faults.find((x) => x.kind === "zero-area")!.at,
    [0.5, 0, 0],
  );
});

test("winding: one flipped triangle, and a mesh turned inside out", () => {
  const b = box("b", [0, 0, 0], [1, 1, 1]);
  const tri = [...b.triangles];
  [tri[1], tri[2]] = [tri[2], tri[1]];
  const r = checkMesh(
    makeMesh({
      ...b,
      triangles: tri,
      regionNames: b.regions.map((x) => x.name),
    }),
  );
  assert.ok(r.counts.winding > 0, r.message);
  const all = [...b.triangles];
  for (let t = 0; t < all.length; t += 3)
    [all[t + 1], all[t + 2]] = [all[t + 2], all[t + 1]];
  const inv = checkMesh(
    makeMesh({
      ...b,
      triangles: all,
      regionNames: b.regions.map((x) => x.name),
    }),
  );
  assert.ok(
    inv.faults.some((f) => f.kind === "winding" && /inside out/.test(f.detail)),
  );
});
