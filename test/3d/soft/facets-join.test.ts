// A facet body joined with a skin and a plate by weld: its stated edges stay creases through the
// join and the faceting, its faces keep their regions (and named groups), and flat colours by
// region reach them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildFacets } from "../../../src/core3d/soft/facets.ts";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { buildPlate } from "../../../src/core3d/soft/plate.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import {
  fromRegionMesh,
  regionTriangles,
} from "../../../src/core3d/look/mesh.ts";
import { pod, seenEdges } from "./polyhedra.ts";

type V3 = [number, number, number];
const EYE: V3 = [9, 6, 10];

/** Is the segment a-b covered by hard edges of the mesh (every hard edge on it, summed length)? */
function hardCover(
  m: { positions: Float64Array | number[]; hardEdges: Uint32Array },
  a: V3,
  b: V3,
): number {
  const P = m.positions;
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(...d);
  const u = d.map((x) => x / L) as V3;
  const off = (i: number) => {
    const w = [P[3 * i] - a[0], P[3 * i + 1] - a[1], P[3 * i + 2] - a[2]];
    const t = w[0] * u[0] + w[1] * u[1] + w[2] * u[2];
    const q = [w[0] - t * u[0], w[1] - t * u[1], w[2] - t * u[2]];
    return { t, r: Math.hypot(q[0], q[1], q[2]) };
  };
  let sum = 0;
  const H = m.hardEdges;
  for (let k = 0; k < H.length; k += 2) {
    const p = off(H[k]);
    const q = off(H[k + 1]);
    if (p.r > 1e-4 || q.r > 1e-4) continue;
    const lo = Math.max(0, Math.min(p.t, q.t));
    const hi = Math.min(L, Math.max(p.t, q.t));
    if (hi > lo) sum += hi - lo;
  }
  return sum / L;
}

test("a facet body welded to a skin with a plate on it: stated edges stay creases, regions and groups kept, flat colours reach them", async () => {
  const k = await MeshKernel.load();
  const hull = buildSkin("hull", {
    sections: [
      { at: 0, shape: "rect", w: 1.2, h: 0.55 },
      { at: 5, shape: "rect", w: 1.2, h: 0.55 },
    ],
    spine: { start: [0, -0.025, -3], dir: [0, 0, 1], length: 5 },
  } as unknown as SkinSpec);
  // a pod 0.2 m beside the hull, its seen faces stated, its back by the hull of the open border
  const P = pod({ n: 8, c: [1.3, -0.05], z0: -2.2, z1: 1.2, r0: 0.5, r1: 0.4 });
  const edges = seenEdges(P, EYE);
  const ring = Object.keys(P.corners).filter((n) => n.startsWith("f"));
  const fp = buildFacets("pod", {
    corners: P.corners,
    edges,
    view: { eye: EYE, at: [1, 0, 0] },
    close: "hull_of_open_border",
    groups: { intake: ring },
  });
  assert.equal(fp.mesh.check?.ok, true, fp.report.join("\n"));
  // a fin plate standing on the hull's top
  const fin = buildPlate("fin", {
    outline: [
      [0, 0.15, -2.6],
      [0, 0.15, -1.2],
      [0, 0.9, -2.4],
      [0, 0.9, -2.8],
    ],
    thickness: 0.08,
    face: "mid",
  });
  // the pod short of the hull: refused with the depth that would reach
  assert.throws(
    () =>
      joinBodies(k, "craft", [
        { name: "hull", body: hull },
        { name: "pod", body: fp, mirror: true },
      ]),
    /pod(\.m)? does not reach any other body; nearest is hull, 0\.2\d* m/,
  );
  const j = joinBodies(k, "craft", [
    { name: "hull", body: hull },
    { name: "pod", body: fp, mirror: true, into: "hull", weld: 0.05 },
    { name: "fin", body: fin },
  ]);
  assert.equal(j.mesh.check?.ok, true, String(j.mesh.check?.message));
  const f = facetBody(k, j, { size: 0.5, symmetry: true });
  assert.equal(f.mesh.check?.ok, true, f.report.join("\n"));
  // every stated edge of the pod seen from the eye stays a crease, on both sides
  for (const [a, b] of edges)
    for (const s of [1, -1]) {
      const A = P.corners[a];
      const Bc = P.corners[b];
      const cov = hardCover(
        f.mesh,
        [s * A[0], A[1], A[2]],
        [s * Bc[0], Bc[1], Bc[2]],
      );
      // the inner side of the pod can be swallowed by the weld piece; all outer edges stay
      if (Math.min(A[0], Bc[0]) > 1.3)
        assert.ok(cov > 0.95, `edge ${a}-${b} (side ${s}): ${cov}`);
    }
  // regions per face and the named group survive, both sides
  const names = f.mesh.regions.map((r) => r.name);
  assert.ok(
    names.some((n) => /^pod:.*intake/.test(n)),
    names.join(", "),
  );
  assert.ok(names.filter((n) => /^pod:.*f\d+/.test(n)).length >= 4);
  // flat colours by region: the body's op, the group
  const lm = fromRegionMesh(f.mesh, "clay");
  const podT = regionTriangles(lm, ["pod"]);
  const groupT = regionTriangles(
    lm,
    names.filter((n) => /intake/.test(n)),
  );
  assert.ok(podT.length > 20, String(podT.length));
  assert.ok(groupT.length >= 2 * 6, String(groupT.length));
  assert.ok(groupT.every((t) => podT.includes(t)));
});
