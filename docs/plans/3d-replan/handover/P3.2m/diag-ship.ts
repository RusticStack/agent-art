// The slivers left by removeSlivers on the raw joined ship at 0.15 m (not product code).
// node docs/plans/3d-replan/handover/P3.2m/diag-ship.ts [size]
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { removeSlivers } from "../../../../../src/core3d/soft/slivers.ts";
import { sliverReport } from "./diag-slivers.ts";

const k = await MeshKernel.load();
const hull = buildSkin("hull", {
  sections: [
    { at: 0, w: 1.6, h: 0.8, round: 0.05 },
    { at: 2.5, w: 0.6, h: 0.4, round: 0.05 },
  ],
  ends: { end: { kind: "point", length: 1 } },
});
const side = buildSkin("pod", {
  spine: { start: [0.75, -0.1, 0.3] },
  sections: [
    { at: 0, w: 0.4, h: 0.35, round: 0.06 },
    { at: 1.4, w: 0.45, h: 0.4, round: 0.08 },
  ],
  ends: { start: "dome" },
});
const ship = joinBodies(k, "ship", [
  { name: "hull", body: hull },
  { name: "pod", body: side, mirror: true },
]);
const size = Number(process.argv[2] ?? 0.15);
const raw = facetBody(k, ship, { size, slivers: 0 });
sliverReport("raw", raw.mesh, 0);
const r = removeSlivers(raw.mesh);
sliverReport("cleared", r.mesh);
console.log(r.reply);
