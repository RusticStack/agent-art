// Mesh kernel: the mesh type, booleans with regions kept, batch, hull, split, exact parts meshed in.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MeshKernel,
  box,
  meshFromJSON,
  meshToJSON,
  meshVolume,
  makeMesh,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/index.ts";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildCaseA } from "./cases.ts";

const k = await MeshKernel.load();
const names = (m: RegionMesh) => m.regions.map((r) => r.name).sort();
const unnamed = (m: RegionMesh) =>
  [...m.region].filter((r) => r >= m.regions.length).length;

test("mesh type: a region per triangle with its operation; JSON round trip keeps everything", () => {
  const b = box("body", [0, 0, 0], [1, 2, 3]);
  assert.equal(b.region.length, b.triangles.length / 3);
  assert.equal(b.regions.length, 6);
  assert.ok(
    b.regions.every((r) => r.op === "body" && r.name.startsWith("body:")),
  );
  assert.ok(b.check?.ok, String(b.check?.message));
  const back = meshFromJSON(JSON.parse(JSON.stringify(meshToJSON(b))));
  assert.deepEqual([...back.positions], [...b.positions]);
  assert.deepEqual(back.regions, b.regions);
  assert.deepEqual([...back.hardEdges], [...b.hardEdges]);
});

test("units are metres (old case M20): a 1 m box has 1 m³", () => {
  assert.ok(Math.abs(meshVolume(box("b", [0, 0, 0], [1, 1, 1])) - 1) < 1e-12);
});

test("difference keeps the body's regions and names the cut faces by the tool (old case M1)", () => {
  const body = box("body", [0, 0, 0], [1, 1, 1]);
  const tool = box("pocket", [0.3, 0.3, 0.8], [0.7, 0.7, 1.2], "wall");
  const r = k.difference(body, tool, "cut1");
  assert.ok(r.check?.ok, String(r.check?.message));
  assert.equal(unnamed(r), 0);
  assert.ok(names(r).includes("pocket:wall"));
  assert.ok(names(r).includes("body:side.+z"));
  assert.ok(Math.abs(meshVolume(r) - (1 - 0.4 * 0.4 * 0.2)) < 1e-5);
});

test("union and intersection keep every face's origin", () => {
  const a = box("a", [0, 0, 0], [1, 1, 1]);
  const b = box("b", [0.5, 0.5, 0.5], [1.5, 1.5, 1.5]);
  const u = k.union(a, b, "u");
  const i = k.intersection(a, b, "i");
  assert.ok(u.check?.ok && i.check?.ok);
  assert.equal(names(u).length, 12);
  assert.ok(Math.abs(meshVolume(i) - 0.125) < 1e-5);
  assert.deepEqual(names(i), [
    "a:side.+x",
    "a:side.+y",
    "a:side.+z",
    "b:side.-x",
    "b:side.-y",
    "b:side.-z",
  ]);
});

test("batch: one body minus forty tools in one call, every tool's faces named", () => {
  const tools: RegionMesh[] = [];
  for (let i = 0; i < 40; i++) {
    const x = 0.02 + (i % 10) * 0.1;
    const z = 0.1 + Math.floor(i / 10) * 0.2;
    tools.push(
      box(`hole${i}`, [x, -0.1, z], [x + 0.05, 0.05, z + 0.05], "wall"),
    );
  }
  const t0 = performance.now();
  const r = k.combineMany(
    "difference",
    [box("body", [0, 0, 0], [1, 0.2, 0.8]), ...tools],
    "holes",
  );
  const ms = performance.now() - t0;
  assert.ok(r.check?.ok, String(r.check?.message));
  for (let i = 0; i < 40; i++)
    assert.ok(names(r).includes(`hole${i}:wall`), `hole${i}`);
  assert.equal(unnamed(r), 0);
  console.log(
    `# batch 40 cuts: ${ms.toFixed(0)} ms, ${r.triangles.length / 3} triangles`,
  );
});

test("hull is one region; split by a plane names the caps", () => {
  const h = k.hull(
    [box("a", [0, 0, 0], [1, 1, 1]), box("b", [2, 0, 0], [2.5, 0.5, 0.5])],
    "hull1",
  );
  assert.deepEqual(names(h), ["hull1:hull"]);
  assert.ok(h.check?.ok);
  const [pos, neg] = k.split(
    box("a", [0, 0, 0], [1, 1, 1]),
    [1, 0, 0],
    0.25,
    "s",
  );
  assert.ok(pos && neg);
  assert.ok(names(pos!).includes("s:cut") && names(neg!).includes("s:cut"));
  assert.ok(
    Math.abs(meshVolume(pos!) - 0.75) < 1e-6 &&
      Math.abs(meshVolume(neg!) - 0.25) < 1e-6,
  );
  assert.ok(pos!.check?.ok && neg!.check?.ok);
});

test("hard edges survive a boolean where the edge is untouched", () => {
  const body = box("body", [0, 0, 0], [1, 1, 1]);
  const r = k.difference(body, box("t", [0.4, 0.4, 0.9], [0.6, 0.6, 1.1]), "c");
  assert.ok(
    r.hardEdges.length / 2 >= 12,
    `hard edges ${r.hardEdges.length / 2}`,
  );
});

test("exact part meshed in: one region per named face, then cut by a skin-like box", async () => {
  const cad = await loadCad();
  const { part } = buildCaseA(cad);
  const m = k.fromExact(part, 0.0001);
  assert.ok(m.check?.ok, String(m.check?.message));
  assert.equal(m.regions.length, 168);
  const r = k.difference(
    m,
    box("cutter", [0.2, 0.03, -0.01], [0.4, 0.1, 0.05], "cut"),
    "c",
  );
  assert.ok(r.check?.ok, String(r.check?.message));
  assert.ok(names(r).includes("cutter:cut"));
  assert.equal(unnamed(r), 0);
});

test("refuses an open mesh with the reason", () => {
  const open = makeMesh({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    triangles: [0, 1, 2],
  });
  assert.throws(
    () => k.union(open, box("b", [0, 0, 0], [1, 1, 1]), "u"),
    /not a closed solid/,
  );
});
