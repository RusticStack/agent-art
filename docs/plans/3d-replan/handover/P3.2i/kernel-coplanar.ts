// Reproduction (not product code) of a mesh check fault: two triangles of one flat face that lie in
// one plane (to rounding) and do not touch are reported as crossing. coplanarOverlap() in
// src/core3d/kernel/mesh/validity.ts returns null both for "not coplanar" and for "coplanar and
// apart"; segTri() then runs on a segment that lies in the other triangle's plane, where its
// determinant is rounding noise (above the 1e-18 cut) and the hit is made up.
//   node docs/plans/3d-replan/handover/P3.2i/kernel-coplanar.ts
// Expected: no self-intersection. Seen: 1 self-intersection "crosses a triangle of f:top".
// The two triangles came from a flat plate's top face (ear clipped); plate.ts now domes its faces
// by 0.1 mm to stay clear of this.
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";

const tris = [
  [
    [1.025873588391112, 0.3224824411758961, 0.3058069464863111],
    [0.8045766302450932, 0.33382601317499083, 2.7342197376878143],
    [1.7183082494612356, 0.2726325972887414, 2.629961354816017],
  ],
  [
    [2.4522787521743887, 0.22616243769848784, 0.6907357527419781],
    [4.492531967445327, 0.09191518044372796, -1.1942016068324155],
    [0.5302607657570781, 0.35716444545649606, -0.6677648167309043],
  ],
];
const m = {
  positions: Float64Array.from(tris.flat(2)),
  triangles: Uint32Array.from([0, 1, 2, 3, 4, 5]),
  region: new Uint32Array(2),
  regions: [{ name: "f:top", op: "f" }],
  hardEdges: new Uint32Array(0),
};
const c = checkMesh(m as never);
console.log(`self-intersections: ${c.counts["self-intersection"]}`);
