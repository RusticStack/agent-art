// Freeze: a soft body or an imported mesh becomes a frozen mesh with fixed connectivity, an id
// per vertex and face, and a connectivity hash every later reply repeats; operations that would
// change connectivity are refused with the call to use instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import { signedVolume } from "../../../src/core3d/soft/geom.ts";
import {
  applyFixed,
  connectivityHash,
  fixedFromJSON,
  fixedToJSON,
  fixedTopologyKinds,
  freezeMesh,
  isFixed,
  toRegionMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import { Rebuilder } from "../../../src/core3d/doc/rebuild.ts";
import { addOps, addSolids, createDoc } from "../../../src/core3d/doc/edit.ts";
import type { SoftBody } from "../../../src/core3d/soft/types.ts";
import type { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { headMesh, limbMesh } from "./shapes.ts";

test("generated shapes are closed, valid and outward", () => {
  for (const m of [headMesh().mesh, limbMesh().mesh]) {
    const c = checkMesh(m);
    assert.ok(c.ok, c.message);
    assert.ok(signedVolume(m.positions, m.triangles) > 0);
  }
});

test("freeze an imported mesh: counts, hash, mirror pairs, ids kept by sculpt", () => {
  const h = headMesh();
  const r = freezeMesh(h.mesh);
  const f = r.fixed;
  assert.equal(f.positions.length / 3, h.mesh.positions.length / 3);
  assert.equal(f.hash, connectivityHash(f.positions.length / 3, f.triangles));
  assert.match(
    r.report[0],
    new RegExp(`^frozen ${f.hash}: \\d+ vertices, \\d+ faces`),
  );
  assert.match(r.report[0], /closed and valid/);
  assert.match(r.report[1], / 0 without a partner/);
  // every vertex off the plane has a partner on the other side
  for (let v = 0; v < f.mirror.length; v++) {
    const u = f.mirror[v];
    assert.ok(u >= 0);
    assert.ok(Math.abs(f.positions[u * 3] + f.positions[v * 3]) < 1e-9);
  }
  const out = applyFixed(f, [
    {
      sculpt: "inflate",
      where: { point: h.at.left_cheek },
      radius: 0.03,
      amount: 0.003,
    },
  ]);
  assert.equal(out.fixed.hash, f.hash);
  assert.equal(out.report[0].startsWith(`frozen ${f.hash}:`), true);
  assert.deepEqual(Array.from(out.fixed.triangles), Array.from(f.triangles));
  // ids are indices: the mesh as the toolset reads it carries them
  const rm = toRegionMesh(out.fixed);
  assert.equal(rm.frozen?.ids[17], 17);
  // the input is never changed
  assert.notDeepEqual(Array.from(out.fixed.positions), Array.from(f.positions));
});

test("hash changes with connectivity and only with connectivity", () => {
  const a = freezeMesh(limbMesh().mesh).fixed;
  const b = freezeMesh(limbMesh({ radius: 0.07 }).mesh).fixed;
  const c = freezeMesh(limbMesh({ cols: 20 }).mesh).fixed;
  assert.equal(a.hash, b.hash);
  assert.notEqual(a.hash, c.hash);
  assert.match(a.hash, /^[0-9a-f]{16}$/);
});

test("saved form round trips; a hand-edited face list is refused", () => {
  const f = applyFixed(freezeMesh(headMesh().mesh).fixed, [
    { region: "nose", sphere: { centre: [0, 0.09, 0.115], radius: 0.03 } },
    { landmark: "left_eye", at: [0.03, 0.13, 0.08] },
  ]).fixed;
  const j = JSON.parse(JSON.stringify(fixedToJSON(f)));
  const g = fixedFromJSON(j);
  assert.equal(g.hash, f.hash);
  assert.deepEqual(
    Array.from(g.regions[0].vertices),
    Array.from(f.regions[0].vertices),
  );
  assert.deepEqual(
    g.landmarks.map((l) => l.name),
    ["left_eye", "right_eye"],
  );
  j.triangles[0] = j.triangles[1];
  assert.throws(() => fixedFromJSON(j), /does not match its faces/);
});

test("recipe: freeze a skin; later kinds that change connectivity are refused with the fixed call", async () => {
  const k = {} as MeshKernel; // the kinds used here never reach the mesh library
  const kinds = fixedTopologyKinds(k);
  const rb = new Rebuilder<SoftBody>({ kinds });
  let doc = createDoc({ name: "pod" }).doc;
  doc = addSolids(doc, [{ name: "pod", kind: "skin" }]).doc;
  doc = addOps(doc, [
    {
      id: "pod",
      kind: "skin",
      solid: "pod",
      stage: "form",
      params: {
        sections: [
          { name: "a", at: 0, w: 0.2, h: 0.2 },
          { name: "b", at: 0.3, w: 0.3, h: 0.25 },
          { name: "c", at: 0.6, w: 0.15, h: 0.12 },
        ],
        detail: 0.03,
      },
    },
    {
      id: "frz",
      kind: "freeze",
      solid: "pod",
      stage: "finish",
      params: {},
      inputs: ["pod"],
    },
    {
      id: "shape",
      kind: "fixed",
      solid: "pod",
      stage: "finish",
      params: {
        statements: [
          {
            sculpt: "inflate",
            where: { point: [0, 0.12, 0.3] },
            radius: 0.08,
            amount: 0.01,
          },
        ],
      },
      inputs: ["frz"],
    },
  ]).doc;
  const r = await rb.rebuild(doc);
  assert.ok(r.ok, r.error?.message ?? "");
  const frz = r.results.get("frz");
  const shaped = r.results.get("shape");
  assert.ok(isFixed(frz) && isFixed(shaped));
  assert.equal(shaped.fixed.hash, frz.fixed.hash);
  assert.match(shaped.report[0], new RegExp(`^frozen ${frz.fixed.hash}`));

  // facet on the frozen body: refused, naming the fixed kind
  const bad = addOps(doc, [
    {
      id: "fct",
      kind: "facet",
      solid: "pod",
      stage: "finish",
      params: { size: 0.05 },
      inputs: ["shape"],
    },
  ]).doc;
  const r2 = await rb.rebuild(bad);
  assert.equal(r2.ok, false);
  assert.match(
    r2.error?.message ?? "",
    /facet refused: input 1 \(shape\) is frozen/,
  );
  assert.match(r2.error?.message ?? "", /use kind "fixed"/);

  // the freeze states its hash: an earlier edit that changes connectivity is refused
  const pinned = {
    ...doc,
    ops: doc.ops.map((o) =>
      o.id === "frz" ? { ...o, params: { hash: frz.fixed.hash } } : o,
    ),
  };
  const changed = {
    ...pinned,
    ops: pinned.ops.map((o) =>
      o.id === "pod" ? { ...o, params: { ...o.params, detail: 0.02 } } : o,
    ),
  };
  const r3 = await rb.rebuild(changed);
  assert.equal(r3.ok, false);
  assert.match(
    r3.error?.message ?? "",
    /now has connectivity [0-9a-f]{16}, the freeze states/,
  );
  // same connectivity (the body moved) is accepted
  const resized = {
    ...pinned,
    ops: pinned.ops.map((o) =>
      o.id === "pod"
        ? { ...o, params: { ...o.params, spine: { start: [0, 0.05, 0] } } }
        : o,
    ),
  };
  const r4 = await rb.rebuild(resized as typeof doc);
  assert.ok(r4.ok, r4.error?.message ?? "");
});
