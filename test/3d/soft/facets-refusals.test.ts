// A facet body accepts its graph or says what to change: refusals name corners, edges and faces by
// the graph's numbers with the smallest change that would pass; the tool makes the winding of
// stated faces consistent itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFacets } from "../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../src/core3d/soft/geom.ts";
import { pod, polyVolume, seenEdges, sideBody } from "./polyhedra.ts";

type V3 = [number, number, number];
const EYE: V3 = [9, 6, 10];
const view = { eye: EYE, at: [1, 0, 0] as V3 };

test("a face that is not flat is refused by its graph name, its worst corner and its best diagonal", () => {
  const P = pod();
  const c = { ...P.corners };
  c.f1 = [c.f1[0], c.f1[1] + 0.25, c.f1[2]];
  const faces = P.faces;
  const names = faces.map((_, i) => `f${i + 1}`);
  assert.throws(
    () =>
      buildFacets("pod", {
        corners: c,
        edges: seenEdges(P, EYE),
        faces,
        face_names: names,
        view,
        tolerance: 0.01,
        close: "cap",
      }),
    (e: Error & { retry?: string }) =>
      /^face f\d+ is not flat: \S+ is [0-9.]+ mm off its plane/.test(
        e.message,
      ) && /add a crease/.test(e.retry ?? ""),
  );
  // split when asked: each split reported, the halves named after the face
  const b = buildFacets("pod", {
    corners: c,
    edges: seenEdges(P, EYE),
    faces,
    face_names: names,
    view,
    tolerance: 0.01,
    split_nonflat: true,
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  const regions = b.mesh.regions.map((r) => r.name);
  assert.ok(
    regions.some((r) => /^pod:f\d+a$/.test(r)),
    regions.join(", "),
  );
});

test("an edge used by three faces is refused with its corners", () => {
  const P = pod();
  const side = P.faces.find((f) => f.length === 4)!;
  // half of a seen side stated again as a triangle: it lies over the side
  const extra = [side[0], side[1], side[2]];
  assert.throws(
    () =>
      buildFacets("pod", {
        corners: P.corners,
        edges: seenEdges(P, EYE),
        faces: [...P.faces, extra],
        view,
      }),
    (e: Error) => /edge \S+-\S+ is used by 3 faces/.test(e.message),
  );
});

test("stated faces in any winding are made consistent by the tool", () => {
  const S = sideBody();
  const eye: V3 = [6, 7, 7];
  const b = buildFacets("sb", {
    corners: S.corners,
    edges: seenEdges(S, eye),
    faces: S.faces.map((f, i) => (i % 2 ? f.slice().reverse() : f)),
    view: { eye, at: [2, -0.2, 0] },
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  const v = signedVolume(b.mesh.positions, b.mesh.triangles);
  assert.ok(Math.abs(v - polyVolume(S)) < 1e-6, `${v} vs ${polyVolume(S)}`);
});
