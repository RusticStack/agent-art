// P3.2t generated proof: the generated craft rebuilt from its four views through from_views, bumps,
// facets, run_in and the view fit; outline numbers per view, corner errors against the truth,
// calls and typed numbers, 8 views beside the true model.
// Run: node docs/plans/3d-replan/handover/P3.2t/gen-proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import {
  craftParts,
  craftReferences,
  concat,
  mirrored,
  TRUTH,
  wholeCraft,
} from "../../../../../test/3d/soft/viewcraft.ts";
import { buildFromViews } from "../../../../../src/core3d/soft/fromviews.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { runIn } from "../../../../../src/core3d/soft/runin.ts";
import { fitToViews } from "../../../../../src/core3d/fit/views.ts";
import { compareOutlines } from "../../../../../src/core3d/compare/outlines.ts";
import {
  findOutline,
  outlineWorld,
  viewFrame,
} from "../../../../../src/core3d/ref/views.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";

const out = process.argv[2] ?? "evidence/P3.2t";
fs.mkdirSync(out, { recursive: true });
const set = craftReferences(path.join(out, "refs"), { origin: true });
const refs = set.refs;
const calls: { call: string; spec: unknown }[] = [];
const call = <T>(name: string, spec: unknown, f: () => T): T => {
  calls.push({ call: name, spec });
  return f();
};
const SIZE = 0.3;

// 1. hull with its canopy bump, faceted
const hullSpec = {
  plan: "top_hull",
  profile: "left_hull",
  envelope: "front_hull",
  section: { family: "spine" as const },
  bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
  facets: SIZE,
};
const hull = call("from_views hull", hullSpec, () =>
  buildFromViews("hull", hullSpec, { refs }),
);
// 2. pod: its own middle plane, a hex section
const podSpec = {
  plan: "top_pod",
  profile: "left_pod",
  section: { family: "hex" as const },
  facets: SIZE,
};
const pod = call("from_views pod", podSpec, () =>
  buildFromViews("pod", podSpec, { refs }),
);
// 3. wing: the plate from the top outline at the height read in the front view, run into the hull
const wingY = -0.15;
const fTop = viewFrame(refs, "pic_top");
const wingOutline = outlineWorld(findOutline(refs, "top_wing"), fTop, 40).map(
  (p) =>
    [Math.round(p[0] * 1000) / 1000, wingY, Math.round(p[2] * 1000) / 1000] as [
      number,
      number,
      number,
    ],
);
const wingSpec = {
  plate: {
    outline_from: "top_wing",
    y: wingY,
    thickness: 0.18,
    edge: { taper: 0.05 },
  },
};
const wing0 = call("plate wing", wingSpec, () =>
  buildSkin("wing", {
    sections: [],
    plate: { outline: wingOutline, thickness: 0.18, edge: { taper: 0.05 } },
  }),
);
const wing = call("run_in wing into hull", { length: 0.6 }, () =>
  runIn("wing_in", wing0, hull, { length: 0.6 }),
);
// 4. fin: a plate on the pod whose tilt is fitted to the front and side silhouettes
const finAt = (deg: number) => craftParts({ fin: deg }).fin;
const fitted = call(
  "fit fin.tilt",
  {
    handles: [{ name: "fin.tilt", value: 0, min: 0, max: 40 }],
    outlines: ["silhouette@pic_front", "silhouette@pic_left"],
  },
  () =>
    fitToViews({
      handles: [{ name: "fin.tilt", value: 0, min: 0, max: 40, unit: "deg" }],
      build: (v) =>
        concat([
          hull.mesh,
          pod.mesh,
          mirrored(pod.mesh),
          wing.mesh,
          mirrored(wing.mesh),
          finAt(v["fin.tilt"]).mesh,
          mirrored(finAt(v["fin.tilt"]).mesh),
        ]),
      refs,
      outlines: [
        { outline: "silhouette", picture: "pic_front" },
        { outline: "silhouette", picture: "pic_left" },
      ],
    }),
);
const fin = finAt(fitted.values["fin.tilt"]);
const model: RegionMesh = concat([
  hull.mesh,
  pod.mesh,
  mirrored(pod.mesh),
  wing.mesh,
  mirrored(wing.mesh),
  fin.mesh,
  mirrored(fin.mesh),
]);

// outline numbers per view and per body
const cmp = await compareOutlines(model, refs, {
  bodies: {
    hull: ["top_hull", "left_hull", "front_hull"],
    pod: ["top_pod", "left_pod"],
  },
  out: path.join(out, "outlines"),
});

// corner errors: every true section corner at the true stations vs the nearest model vertex there
const hs = TRUTH.hull.stations;
// the model's section at z: per triangle the segment where it crosses the plane
const sliceAt = (m: RegionMesh, z: number): number[][][] => {
  const segs: number[][][] = [];
  const P = m.positions;
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const pts: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const a = T[t + k] * 3;
      const b = T[t + ((k + 1) % 3)] * 3;
      const za = P[a + 2] - z;
      const zb = P[b + 2] - z;
      if (za * zb > 0 || za === zb) continue;
      const s = za / (za - zb);
      pts.push([
        P[a] + s * (P[b] - P[a]),
        P[a + 1] + s * (P[b + 1] - P[a + 1]),
      ]);
    }
    if (pts.length >= 2) segs.push([pts[0], pts[1]]);
  }
  return segs;
};
const nearAt = (m: RegionMesh, p: number[]) => {
  let best = Infinity;
  for (const [a, b] of sliceAt(m, p[2])) {
    const d = [b[0] - a[0], b[1] - a[1]];
    const L = d[0] * d[0] + d[1] * d[1] || 1;
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L),
    );
    best = Math.min(
      best,
      Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1]),
    );
  }
  return best;
};
const truthHull = craftParts().hull;
const cornerErr: string[] = [];
for (const [z] of hs.slice(1, 4)) {
  const ds: number[] = [];
  for (let i = 0; i < truthHull.mesh.positions.length; i += 3) {
    const P = truthHull.mesh.positions;
    if (Math.abs(P[i + 2] - z) < 1e-6)
      ds.push(nearAt(hull.mesh, [P[i], P[i + 1], z]));
  }
  if (ds.length)
    cornerErr.push(
      `z ${z}: ${ds.length} true section points, median ${ds.sort((a, b) => a - b)[ds.length >> 1].toFixed(3)} m, worst ${Math.max(...ds).toFixed(3)} m`,
    );
}
let canopyTop = -Infinity;
for (let i = 1; i < hull.mesh.positions.length; i += 3)
  canopyTop = Math.max(canopyTop, hull.mesh.positions[i]);
const truthTop = 0.85 + 0.2 + TRUTH.canopy.rise;
const typed =
  JSON.stringify(calls.map((c) => c.spec)).match(/-?\d+(\.\d+)?/g)?.length ?? 0;
const lines = [
  `calls: ${calls.length} (${calls.map((c) => c.call).join("; ")}); typed numbers: ${typed}`,
  ...hull.report.slice(0, 4),
  ...hull.report.filter((l) => /^facets|triangles under/.test(l)),
  ...pod.report.slice(0, 3),
  ...wing.report.slice(0, 1),
  ...fitted.lines.slice(0, 2),
  `fin tilt: fitted ${fitted.values["fin.tilt"]} deg, true ${TRUTH.fin.tilt} deg`,
  `pod middle x: ${pod.views?.centre} m, true ${TRUTH.pod.x} m`,
  `canopy top: ${canopyTop.toFixed(3)} m, true ${truthTop.toFixed(3)} m`,
  "hull section corners vs truth:",
  ...cornerErr,
  "outline numbers:",
  ...cmp.lines,
];
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));

const studio = new Studio();
const opts = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
fs.writeFileSync(
  path.join(out, "model-8views.png"),
  (await studio.sheet(fromRegionMesh(model, "clay"), opts)).png,
);
fs.writeFileSync(
  path.join(out, "truth-8views.png"),
  (await studio.sheet(fromRegionMesh(wholeCraft(craftParts()), "clay"), opts))
    .png,
);
await studio.close();
console.log("sheets:", cmp.sheets.join(" "));
