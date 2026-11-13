// Validity faults carry their triangle numbers; coplanar overlaps count as self-intersection;
// the check after each operation can be coarsened or skipped with one full check at the end;
// rims a cut makes are hard edges.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MeshKernel,
  box,
  checkMesh,
  finalCheck,
  kernelWithCheck,
  makeMesh,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/index.ts";

const k = await MeshKernel.load();

const join = (a: RegionMesh, b: RegionMesh): RegionMesh => {
  const off = a.positions.length / 3;
  return makeMesh({
    positions: [...a.positions, ...b.positions],
    triangles: [...a.triangles, ...[...b.triangles].map((v) => v + off)],
    region: [...a.region, ...[...b.region].map((r) => r + a.regions.length)],
    regionNames: [...a.regions, ...b.regions].map((r) => r.name),
  });
};
const tri = (m: RegionMesh, t: number) => [
  ...m.triangles.slice(t * 3, t * 3 + 3),
];

test("every fault lists its triangles: open edge, non-manifold edge, zero area, flipped, floating, crossing pair", () => {
  const b = box("b", [0, 0, 0], [1, 1, 1]);
  const T = b.triangles.length / 3;
  // open: drop triangle 0
  const open = makeMesh({
    ...b,
    triangles: [...b.triangles].slice(3),
    region: [...b.region].slice(1),
    regionNames: b.regions.map((r) => r.name),
  });
  const ro = checkMesh(open);
  const fo = ro.faults.filter((f) => f.kind === "open");
  assert.ok(fo.length >= 3);
  for (const f of fo) {
    assert.equal(f.edge, "open");
    assert.equal(f.triangles.length, 1);
    assert.ok(f.triangles[0] < T - 1);
  }
  // non-manifold: a fin on the edge of triangle 0
  const [v0, v1] = tri(b, 0);
  const fin = makeMesh({
    positions: [...b.positions, 5, 5, 5],
    triangles: [...b.triangles, v0, v1, b.positions.length / 3],
    region: [...b.region, 0],
    regionNames: b.regions.map((r) => r.name),
  });
  const nm = checkMesh(fin).faults.find((f) => f.edge === "non-manifold")!;
  assert.ok(nm, "non-manifold edge found");
  assert.equal(nm.triangles.length, 3);
  assert.ok(nm.triangles.includes(0) && nm.triangles.includes(T));
  // zero area: triangle 0 collapsed onto one vertex
  const flat = makeMesh({
    positions: [...b.positions],
    triangles: [v0, v0, v1, ...[...b.triangles].slice(3)],
    region: [...b.region],
    regionNames: b.regions.map((r) => r.name),
  });
  const za = checkMesh(flat).faults.find((f) => f.kind === "zero-area")!;
  assert.deepEqual(za.triangles, [0]);
  // flipped: triangle 5 turned over; the faulty edges name it
  const flipped = [...b.triangles];
  [flipped[16], flipped[17]] = [flipped[17], flipped[16]];
  const rw = checkMesh(
    makeMesh({
      ...b,
      triangles: flipped,
      regionNames: b.regions.map((r) => r.name),
    }),
  );
  const fw = rw.faults.filter((f) => f.kind === "winding");
  assert.ok(fw.length > 0, rw.message);
  assert.ok(
    fw.every((f) => f.triangles.includes(5)),
    JSON.stringify(fw),
  );
  // floating: the second box is its own piece, all of its triangles listed
  const two = join(b, box("c", [3, 0, 0], [4, 1, 1]));
  const fl = checkMesh(two).faults.find((f) => f.kind === "floating")!;
  assert.equal(fl.triangles.length, T);
  assert.ok(fl.triangles.every((t) => t >= T));
  // crossing pair: one triangle of each box
  const cross = checkMesh(join(b, box("c", [0.5, 0.3, 0.6], [1.5, 1.4, 1.7])), {
    pieces: 2,
  });
  const si = cross.faults.find((f) => f.kind === "self-intersection")!;
  assert.equal(si.triangles.length, 2);
  assert.ok(
    si.triangles.some((t) => t < T) && si.triangles.some((t) => t >= T),
  );
  assert.match(si.detail, /^crosses /);
});

test("coplanar overlap: two boxes sharing part of a face plane are a self-intersection; a gap of 1 micrometre is not", () => {
  const a = box("a", [0, 0, 0], [1, 1, 1]);
  const T = a.triangles.length / 3;
  const r = checkMesh(join(a, box("c", [0.5, 0.5, 1], [1.5, 1.5, 2])), {
    pieces: 2,
  });
  assert.ok(r.counts["self-intersection"] > 0, r.message);
  const f = r.faults.find((x) => x.kind === "self-intersection")!;
  assert.match(f.detail, /overlaps \(coplanar\)/);
  assert.ok(Math.abs(f.at[2] - 1) < 1e-3, `at ${f.at}`);
  assert.ok(f.triangles.some((t) => t < T) && f.triangles.some((t) => t >= T));
  const apart = checkMesh(
    join(a, box("c", [0.5, 0.5, 1.000001], [1.5, 1.5, 2])),
    { pieces: 2 },
  );
  assert.equal(apart.counts["self-intersection"], 0, apart.message);
  // side by side, touching only along one face line: not an overlap
  const touch = checkMesh(join(a, box("c", [1, 0, 0], [2, 1, 1])), {
    pieces: 2,
  });
  assert.equal(touch.counts["self-intersection"], 0, touch.message);
});

test("check policy: quick skips the self-intersection test (report partial), none leaves no report, the final check runs once", () => {
  const args = {
    op: "f",
    primitives: [
      {
        kind: "sphere" as const,
        name: "s",
        center: [0, 0, 0] as [number, number, number],
        radius: 0.5,
      },
    ],
    smoothness: 0,
    resolution: 0.05,
  };
  const full = k.field(args);
  assert.equal(full.check!.partial, undefined);
  const quick = kernelWithCheck(k, { check: "quick" }).field(args);
  assert.equal(quick.check!.partial, true);
  assert.match(quick.check!.message, /without the self-intersection test/);
  const auto = kernelWithCheck(k, { check: "auto", fullBelow: 10 }).field(args);
  assert.equal(auto.check!.partial, true);
  const autoSmall = kernelWithCheck(k, { check: "auto" }).field(args);
  assert.equal(autoSmall.check!.partial, undefined);
  const none = kernelWithCheck(k, { check: "none" }).field(args);
  assert.equal(none.check, undefined);
  const rep = finalCheck(none);
  assert.ok(rep.ok, rep.message);
  assert.equal(none.check, rep);
  assert.equal(rep.partial, undefined);
  // the policy reaches booleans too, and does not stick to the plain kernel
  const cut = kernelWithCheck(k, { check: "quick" }).difference(
    full,
    box("t", [0, 0, 0], [1, 1, 1]),
    "c",
  );
  assert.equal(cut.check!.partial, true);
  assert.equal(k.field(args).check!.partial, undefined);
});

test("rims a cut makes are hard edges; a split marks its cap rim; a union adds none", () => {
  const body = box("b", [0, 0, 0], [1, 1, 1]);
  const cut = k.difference(
    body,
    box("t", [0.3, 0.3, 0.5], [0.7, 0.7, 1.5]),
    "c",
  );
  assert.ok(cut.check!.ok, cut.check!.message);
  const segs = (m: RegionMesh) => {
    const out: [number[], number[]][] = [];
    for (let e = 0; e < m.hardEdges.length; e += 2)
      out.push([
        [0, 1, 2].map((a) => m.positions[m.hardEdges[e] * 3 + a]),
        [0, 1, 2].map((a) => m.positions[m.hardEdges[e + 1] * 3 + a]),
      ]);
    return out;
  };
  // the box's own 12 edges are hard from the start and stay hard; the rest are the pocket's rims
  const inPocket = (v: number[]) =>
    v[0] > 0.29 && v[0] < 0.71 && v[1] > 0.29 && v[1] < 0.71;
  const hard = segs(cut).filter(([p, q]) => inPocket(p) && inPocket(q));
  assert.equal(
    segs(k.difference(body, box("t", [3, 3, 3], [4, 4, 4]), "c0")).length > 0,
    true,
  );
  // the pocket's mouth rim on the top (z = 1) and the floor rim (z = 0.5): 4 sides each
  const onTop = hard.filter(
    ([p, q]) => Math.abs(p[2] - 1) < 1e-6 && Math.abs(q[2] - 1) < 1e-6,
  );
  const onFloor = hard.filter(
    ([p, q]) => Math.abs(p[2] - 0.5) < 1e-6 && Math.abs(q[2] - 0.5) < 1e-6,
  );
  const len = (l: [number[], number[]][]) =>
    l.reduce(
      (s, [p, q]) => s + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
      0,
    );
  assert.ok(Math.abs(len(onTop) - 1.6) < 1e-6, `mouth rim ${len(onTop)} m`);
  assert.ok(Math.abs(len(onFloor) - 1.6) < 1e-6, `floor rim ${len(onFloor)} m`);
  // the pocket's four upright corners stay hard as the tool box's own edges (carried, not rims)
  const upright = hard.filter(([p, q]) => Math.abs(p[2] - q[2]) > 1e-6);
  assert.ok(Math.abs(len(upright) - 2) < 1e-6, `corners ${len(upright)} m`);
  const [top] = k.split(body, [0, 0, 1], 0.5, "s");
  assert.ok(top);
  let rim = 0;
  for (let e = 0; e < top.hardEdges.length; e += 2) {
    const z1 = top.positions[top.hardEdges[e] * 3 + 2];
    const z2 = top.positions[top.hardEdges[e + 1] * 3 + 2];
    if (Math.abs(z1 - 0.5) < 1e-6 && Math.abs(z2 - 0.5) < 1e-6) rim++;
  }
  assert.ok(rim >= 4, `split rim edges ${rim}`);
  // a union adds no rim: every hard edge lies on an edge line of one of the two boxes
  const u = k.union(body, box("u", [0.5, 0.5, 0.5], [1.5, 1.5, 1.5]), "u");
  const onBoxEdge = (v: number[], set: number[]) =>
    v.filter((c) => set.some((s) => Math.abs(c - s) < 1e-6)).length >= 2;
  for (const [p, q] of segs(u))
    assert.ok(
      (onBoxEdge(p, [0, 1]) && onBoxEdge(q, [0, 1])) ||
        (onBoxEdge(p, [0.5, 1.5]) && onBoxEdge(q, [0.5, 1.5])),
      `union hard edge ${p} ${q}`,
    );
});
