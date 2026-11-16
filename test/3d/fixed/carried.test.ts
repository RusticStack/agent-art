// Carried data survives: UVs per face corner, face groups and per-vertex arrays (skin weights,
// opaque to this layer) are unchanged by sculpts, handles and morphs. The facets are the frozen
// faces, flat shaded by default; the stated smooth shading still applies to the frozen mesh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shadingNormals } from "../../../src/core3d/look/shading.ts";
import {
  applyFixed,
  freezeMesh,
  posed,
  toRegionMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import { headMesh } from "./shapes.ts";

test("UVs, face groups and per-vertex arrays are unchanged by sculpt, handle and morph", () => {
  const head = headMesh();
  const V = head.mesh.positions.length / 3;
  const F = head.mesh.triangles.length / 3;
  const uv = Array.from({ length: F * 6 }, (_, i) => (i * 0.37) % 1);
  // four influences per vertex: bone indices and weights, any numbers to this layer
  const skin = Array.from({ length: V * 8 }, (_, i) =>
    i % 8 < 4 ? i % 5 : 0.25,
  );
  const f0 = freezeMesh(head.mesh, {
    uv,
    perVertex: { skin: { stride: 8, data: skin } },
  }).fixed;
  const r = applyFixed(f0, [
    { landmark: "chin", at: head.at.chin },
    { landmark: "crown", at: head.at.crown },
    {
      sculpt: "inflate",
      where: { point: head.at.left_cheek },
      radius: 0.03,
      amount: 0.004,
    },
    { handle: "length", from: "chin", to: "crown", metres: 0.23 },
    { morph: "begin", name: "brow_up" },
    {
      sculpt: "move",
      where: { point: head.at.brow_mid },
      radius: 0.03,
      by: [0, 0.006, 0],
    },
    { morph: "end" },
    { carry: "tag", data: Array.from({ length: V }, (_, i) => i) },
  ]);
  const f = r.fixed;
  assert.deepEqual(
    Array.from(f.carried.uv ?? []),
    Array.from(Float32Array.from(uv)),
  );
  assert.deepEqual(
    Array.from(f.carried.perVertex.skin.data),
    Array.from(Float32Array.from(skin)),
  );
  assert.equal(f.carried.perVertex.tag.data[123], 123);
  assert.deepEqual(Array.from(f.faceGroup), Array.from(head.mesh.region));
  assert.deepEqual(
    f.groups,
    head.mesh.regions.map((x) => x.name),
  );
  assert.throws(
    () => applyFixed(f0, [{ carry: "skin", stride: 4, data: [1, 2, 3] }]),
    /it needs stride x vertices = 4 x \d+/,
  );
});

test("facets are the frozen faces, flat by default; smooth shading still applies", () => {
  const head = headMesh();
  const f = applyFixed(freezeMesh(head.mesh).fixed, [
    { morph: "begin", name: "wide" },
    {
      sculpt: "inflate",
      where: { point: head.at.left_cheek },
      radius: 0.04,
      amount: 0.004,
    },
    { morph: "end" },
  ]).fixed;
  const m = toRegionMesh(f, posed(f, { wide: 1 }));
  assert.equal(m.triangles.length, f.triangles.length);
  const flat = shadingNormals(m, { default: "flat" });
  // flat: the three corners of a face share its normal
  for (let t = 0; t < 50; t++)
    for (let k = 1; k < 3; k++)
      for (let c = 0; c < 3; c++)
        assert.equal(flat.normals[t * 9 + k * 3 + c], flat.normals[t * 9 + c]);
  const smooth = shadingNormals(m, { default: "smooth", crease_deg: 60 });
  assert.ok(smooth.counts.smoothEdges > 0);
  assert.ok(smooth.counts.smoothTriangles > 0);
});
