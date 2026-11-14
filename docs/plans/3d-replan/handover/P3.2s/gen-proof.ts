// P3.2s generated proof (not product code): a side body (ridge, ramp, outer side with a crease,
// chamfer and belly) and its mirror beside the faceted hull, rendered flat through a known camera;
// from that one picture: camera from mirrored pairs, lines, the body's facet graph, its lift, and
// the body closed by mirror_about with a belly and chamfer, all through trace calls.
//   node docs/plans/3d-replan/handover/P3.2s/gen-proof.ts <out dir> [calls.json]
// The optional calls file holds the facets calls after the first (graph repairs, seeds, close).
import fs from "node:fs";
import path from "node:path";
import { meshCentre } from "../../../../../src/core3d/ref/camera.ts";
import { camBasis } from "../../../../../src/core3d/ref/campairs.ts";
import { projectB, type Px } from "../../../../../src/core3d/ref/symmetry.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";
import { hullMesh, renderFlat } from "../../../../../test/3d/ref/hull.ts";
import {
  joinMeshes,
  polyMesh,
  TRUTH,
  W,
  H,
} from "../../../../../test/3d/ref/podscene.ts";
import { polyVolume, sideBody } from "../../../../../test/3d/soft/polyhedra.ts";

type V3 = [number, number, number];
const [out, callsFile] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
// the side body, 1.6 times the generator's size about its middle, beside the hull
const SB0 = sideBody({ cx: 2.6, yb: -0.7, rear: 1 });
const SB = {
  faces: SB0.faces,
  corners: Object.fromEntries(
    Object.entries(SB0.corners).map(([k, p]) => [
      k,
      [2.6 + 1.6 * (p[0] - 2.6), -0.2 + 1.6 * (p[1] + 0.2), 1.6 * p[2]] as V3,
    ]),
  ),
};
const SCENE = joinMeshes([hullMesh(), polyMesh(SB), polyMesh(SB, true)]);
const B = camBasis(TRUTH, meshCentre(SCENE).centre, W, H);
const pic = path.join(out, "side.png");
fs.writeFileSync(
  pic,
  await encodePng({
    width: W,
    height: H,
    channels: 3,
    data: renderFlat(SCENE, B, W, H, {
      contrast: Number(process.env.CONTRAST ?? 1),
      grain: 0,
    }),
  }),
);
const state = path.join(out, "s.json");
if (fs.existsSync(state)) fs.rmSync(state);
let calls = 0;
const call = async (c: Record<string, unknown>) => {
  calls++;
  const r = (await run(state, c)) as Record<string, unknown>;
  if (r.ok === false) throw new Error(JSON.stringify(r));
  return r;
};
await call({ op: "open", picture: pic, view: "perspective" });
const pairs: [string, V3][] = [
  ["h_top_rear", [0.35, 0.45, -3]],
  ["h_up_rear", [0.6, 0.3, -3]],
  ["h_low_rear", [0.75, -0.05, -3]],
  ["h_up_front", [0.27, 0.135, 3]],
  ["h_low_front", [0.3375, -0.0225, 3]],
  ["s_m1", SB.corners.m1],
  ["s_r1", SB.corners.r1],
  ["s_m3", SB.corners.m3],
  ["s_r2", SB.corners.r2],
];
const pts: Record<string, Px> = {};
for (const [n, X] of pairs) {
  pts[`${n}_l`] = projectB(B, X)!;
  pts[`${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
}
pts.c_rear = projectB(B, [0, 0.5, -3])!;
pts.c_front = projectB(B, [0, 0.225, 3])!;
await call({ op: "points", points: pts });
await call({
  op: "camera",
  mirror: pairs.map(([n]) => ({ name: n, left: `${n}_l`, right: `${n}_r` })),
  centre: ["c_rear", "c_front"],
  along: [{ from: "s_r1", to: "s_m1", axis: "z" }],
  length: { from: "c_rear", to: "c_front", m: Math.hypot(6, 0.275) },
  origin: "c_rear",
  shift: false,
});
// faint borders between faces of near greys: the more sensitive line finder
const lines = await call({
  op: "lines",
  sensitivity: Number(process.env.SENS ?? 2),
  min_length: Number(process.env.MINLEN ?? 15),
});
console.log(lines.lines);
// the body's region on the picture
const P = Object.values(SB.corners).map((p) => projectB(B, p)!);
const xs = P.map((p) => p[0]);
const ys = P.map((p) => p[1]);
const rect = [
  Math.round(Math.min(...xs) - 14),
  Math.round(Math.min(...ys) - 14),
  Math.round(Math.max(...xs) - Math.min(...xs) + 28),
  Math.round(Math.max(...ys) - Math.min(...ys) + 28),
];
const show = (r: Record<string, unknown>, keys: string[]) =>
  console.log(
    JSON.stringify(
      Object.fromEntries(Object.entries(r).filter(([k]) => keys.includes(k))),
      null,
      1,
    ),
  );
const keys = [
  "graph",
  "changed",
  "dangling",
  "lift",
  "seeds",
  "corners",
  "bad_checks",
  "missing_creases",
  "picture",
  "body",
  "body_fix",
  "body_picture",
  "body_marks",
];
show(await call({ op: "facets", part: "sb", rect, only: "corners" }), keys);
const more = callsFile
  ? (JSON.parse(fs.readFileSync(callsFile, "utf8")) as Record<
      string,
      unknown
    >[])
  : [];
let last: Record<string, unknown> = {};
for (const c of more) {
  last = await call({ op: "facets", part: "sb", ...c });
  show(last, keys);
}
console.log(
  `trace calls: ${calls} (open, points, camera, lines, ${calls - 4} facets)`,
);
// corner errors against the truth (the solved frame: origin at the hull's rear top centre)
const truth: V3[] = Object.values(SB.corners).map((p) => [
  p[0],
  p[1] - 0.5,
  p[2] + 3,
]);
const lifted = ((last.corners ?? []) as string[])
  .map((l) => /^(\S+) \[([^\]]+)\] m/.exec(l))
  .filter((m): m is RegExpExecArray => !!m)
  .map((m) => ({ name: m[1], at: m[2].split(",").map(Number) as V3 }));
const err = lifted.map((c) => ({
  name: c.name,
  m: Math.min(
    ...truth.map((q) =>
      Math.hypot(c.at[0] - q[0], c.at[1] - q[1], c.at[2] - q[2]),
    ),
  ),
}));
err.sort((a, b) => a.m - b.m);
if (err.length)
  console.log(
    `corner errors: ${err.length} corners, median ${err[err.length >> 1].m.toFixed(3)} m, worst ${err[err.length - 1].name} ${err[err.length - 1].m.toFixed(3)} m`,
  );
console.log(`true volume ${polyVolume(SB).toFixed(4)} m3`);
// the true body alone in 8 views (same frame), beside the built one
const tm = polyMesh(SB);
const shifted = Float64Array.from(tm.positions, (v, i) =>
  i % 3 === 1 ? v - 0.5 : i % 3 === 2 ? v + 3 : v,
);
const t = await lookSheet(
  { positions: shifted, indices: tm.indices },
  { tile: 700 },
);
fs.writeFileSync(path.join(out, "true-8views.png"), t.png);
if (typeof last.body_picture === "string" && fs.existsSync(last.body_picture))
  fs.copyFileSync(last.body_picture, path.join(out, "built-8views.png"));
console.log(path.join(out, "true-8views.png"));
