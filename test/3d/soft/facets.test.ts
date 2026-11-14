// Facet bodies: faces found as the smallest loops of the stated edges seen through a view, made
// planar along the view rays or split along a stated or reported diagonal, mirrored across the
// centre plane, and the open border closed per loop by a stated rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFacets,
  type FacetsSpec,
} from "../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../src/core3d/soft/geom.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { softKinds } from "../../../src/core3d/soft/evaluator.ts";
import { facetBody } from "../../../src/core3d/soft/join.ts";
import {
  halfHull,
  lBlock,
  pod,
  polyVolume,
  seenEdges,
  seenFaces,
} from "./polyhedra.ts";

type V3 = [number, number, number];
const EYE: V3 = [9, 6, 10];
const view = { eye: EYE, at: [1, 0, 0] as V3 };
const vol = (b: ReturnType<typeof buildFacets>) =>
  signedVolume(b.mesh.positions, b.mesh.triangles);
const regions = (b: ReturnType<typeof buildFacets>) =>
  b.mesh.regions.map((r) => r.name);

test("a convex pod beside the centre plane: seen faces found, the rest by the hull of the open border", () => {
  const P = pod();
  const spec: FacetsSpec = {
    corners: P.corners,
    edges: seenEdges(P, EYE),
    view,
    close: "hull_of_open_border",
  };
  const b = buildFacets("pod", spec);
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  assert.ok(
    Math.abs(vol(b) - polyVolume(P)) < 1e-6 * 100,
    `${vol(b)} vs ${polyVolume(P)}`,
  );
  const seen = seenFaces(P, EYE).length;
  assert.equal(regions(b).filter((r) => /^pod:f\d+$/.test(r)).length, seen);
  assert.match(b.report[0], /closed and valid/);
  assert.ok(
    b.report.some((l) => /open border: open1/.test(l)),
    b.report.join("\n"),
  );
  assert.ok(b.report.some((l) => /hull_of_open_border: \d+ triangles/.test(l)));
  // every seen edge is a crease line
  assert.ok(b.lines.length >= spec.edges.length);
  assert.ok(b.landmarks.some((l) => l.name === "f0"));
});

test("a non-convex block: an L-shaped face stays one face, the border dropped to a flat belly", () => {
  const P = lBlock();
  const b = buildFacets("blk", {
    corners: P.corners,
    edges: seenEdges(P, EYE),
    view,
    close: { belly: "flat" },
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  // seen: the top and the sides toward the eye; the belly drops the lower border (already flat)
  assert.ok(
    Math.abs(vol(b) - polyVolume(P)) < 1e-6,
    `${vol(b)} vs ${polyVolume(P)}`,
  );
  // the L-shaped top is one region (6 corners), not split
  const top = b.mesh.regions.findIndex(
    (r) => b.mesh.triangles.length > 0 && r.name.startsWith("blk:f"),
  );
  assert.ok(top >= 0);
  assert.ok(!b.report.some((l) => /split along/.test(l)), b.report.join("\n"));
});

test("a body across the centre plane: the far side by the mirror, corners near the plane snapped", () => {
  const P = halfHull();
  const c = { ...P.corners };
  // a corner of the top centre line lies 1 cm off the plane
  c.n0 = [0.01, c.n0[1], c.n0[2]];
  const b = buildFacets("hull", {
    corners: c,
    edges: seenEdges(P, EYE),
    view,
    close: { belly: "flat" },
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  assert.ok(
    b.report.some((l) => /snapped onto the centre plane: n0/.test(l)),
    b.report.join("\n"),
  );
  assert.ok(regions(b).some((r) => /\.m$/.test(r)));
  // symmetric: the box is centred on x = 0
  const xs = [...b.mesh.positions].filter((_, i) => i % 3 === 0);
  assert.ok(Math.abs(Math.max(...xs) + Math.min(...xs)) < 1e-9);
  assert.match(b.report[0], /mirrored/);
});

test("a face off its plane: corners moved along their view rays within the tolerance, the picture unchanged", () => {
  const P = pod();
  const c = { ...P.corners };
  // f0 pushed 1 cm along its view ray: the picture stays, the face is not planar any more
  const d = c.f0.map((v, k) => v - EYE[k]);
  const l = Math.hypot(...d);
  c.f0 = c.f0.map((v, k) => v + (0.01 * d[k]) / l) as V3;
  const b = buildFacets("pod", {
    corners: c,
    edges: seenEdges(P, EYE),
    view,
    tolerance: 0.03,
    close: "hull_of_open_border",
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  const line = b.report.find((x) => x.startsWith("made planar"));
  assert.ok(line && /f0/.test(line), b.report.join("\n"));
  assert.ok(Math.abs(vol(b) - polyVolume(P)) < 0.01 * polyVolume(P));
});

test("a face too far off its plane is refused with its best diagonal, split when asked or along a stated diagonal", () => {
  const P = pod();
  const c = { ...P.corners };
  c.f1 = [c.f1[0], c.f1[1] + 0.25, c.f1[2]];
  const base = {
    corners: c,
    edges: seenEdges(P, EYE),
    view,
    tolerance: 0.01,
    close: "hull_of_open_border" as const,
  };
  assert.throws(
    () => buildFacets("pod", base),
    (e: Error & { retry?: string }) =>
      /is not flat: \S+ is [0-9.]+ mm off its plane/.test(e.message) &&
      /add a crease \S+-\S+/.test(e.retry ?? "") &&
      /split_nonflat/.test(e.retry ?? ""),
  );
  const b = buildFacets("pod", { ...base, split_nonflat: true });
  const split = b.report.filter((x) => /split along/.test(x));
  assert.ok(split.length >= 1, b.report.join("\n"));
  assert.match(split[0], /best diagonal/);
  const s = buildFacets("pod", {
    ...base,
    diagonals: [
      ["r1", "f2"],
      ["r0", "f1"],
    ],
  });
  assert.ok(
    s.report.some((x) =>
      /split along (r1-f2|f2-r1|r0-f1|f1-r0) \(stated\)/.test(x),
    ),
    s.report.join("\n"),
  );
});

test("half a body seen from outside closes by its own middle plane", () => {
  // the outer half of a pod: its open border lies in the plane x = 2.5
  const P = pod({ n: 8, phase: 0 });
  const outer = Object.fromEntries(
    Object.entries(P.corners).filter(([, p]) => p[0] >= 2.5 - 1e-9),
  );
  const eye: V3 = [12, 1, 2];
  const faces = P.faces.filter(
    (f) => f.every((k) => k in outer) && f.length === 4,
  );
  const edges = faces.flatMap((f) =>
    f.map((a, i) => [a, f[(i + 1) % f.length]]),
  );
  // the cut ends of the half: stated as faces (seen nearly edge-on)
  const ends = [
    ["f6", "f7", "f0", "f1", "f2"],
    ["r6", "r7", "r0", "r1", "r2"],
  ];
  const b = buildFacets("half", {
    corners: outer,
    edges,
    faces: ends,
    view: { eye, at: [2.5, -0.3, -0.5] },
    close: { mirror_own: true },
    symmetry: false,
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  assert.ok(
    b.report.some((l) => /own middle plane/.test(l)),
    b.report.join("\n"),
  );
  assert.ok(
    Math.abs(vol(b) - polyVolume(P)) < 1e-6,
    `${vol(b)} vs ${polyVolume(P)}`,
  );
});

test("extrude and back close a loop; the soft evaluator builds kind facets and faceting keeps its faces", async () => {
  const P = lBlock();
  const edges = seenEdges(P, EYE);
  // seen from straight above: the top only; extruded down by the block's height it is the block
  const top = P.faces[0];
  const tops = Object.fromEntries(top.map((n) => [n, P.corners[n]]));
  const e = buildFacets("blk", {
    corners: tops,
    edges: [[...top, top[0]]],
    view: { dir: [0, -1, 0], up: [0, 0, -1] },
    close: { extrude: { along: [0, -1, 0], by: 0.6 } },
  });
  assert.equal(e.mesh.check?.ok, true, e.report.join("\n"));
  assert.ok(Math.abs(vol(e) - polyVolume(P)) < 1e-9, `${vol(e)}`);
  // a loop edge along the extrude direction would make a side without area: refused by name
  assert.throws(
    () =>
      buildFacets("blk", {
        corners: P.corners,
        edges,
        view,
        close: { extrude: { along: [0, -1, 0], by: 0.2 } },
      }),
    /runs along the direction/,
  );
  assert.ok(
    e.report.some((l) => /extruded 0\.6/.test(l)),
    e.report.join("\n"),
  );
  const bk = buildFacets("blk", {
    corners: P.corners,
    edges,
    view,
    close: { back: { point: [0, -0.5, 0], normal: [0, 1, 0] } },
  });
  assert.equal(bk.mesh.check?.ok, true, bk.report.join("\n"));
  assert.ok(vol(bk) > polyVolume(P));
  const k = await MeshKernel.load();
  const r = softKinds(k).facets({
    op: { id: "blk", kind: "facets" },
    params: { corners: P.corners, edges, view, close: { belly: "flat" } },
    inputs: [],
  } as never);
  const f = facetBody(k, r.value, { size: 0.5 });
  assert.equal(f.mesh.triangles.length, r.value.mesh.triangles.length);
  assert.match(f.report[0], /facet body kept as built/);
});

test("refusals name the loop or the edges and the call that works", () => {
  const P = pod();
  assert.throws(
    () =>
      buildFacets("pod", {
        corners: P.corners,
        edges: seenEdges(P, EYE),
        view,
      }),
    (e: Error & { retry?: string }) =>
      /loop open1 .* no closing rule/.test(e.message) &&
      /belly/.test(e.retry ?? ""),
  );
  assert.throws(
    () =>
      buildFacets("pod", {
        corners: P.corners,
        edges: [...seenEdges(P, EYE), ["f0", "r3"], ["f3", "r0"]],
        view,
        close: "hull_of_open_border",
      }),
    /cross in the view/,
  );
  assert.throws(
    () =>
      buildFacets("pod", {
        corners: P.corners,
        edges: seenEdges(P, EYE),
        view,
        close: { open7: "cap" },
      }),
    /close.open7: no open loop/,
  );
});
