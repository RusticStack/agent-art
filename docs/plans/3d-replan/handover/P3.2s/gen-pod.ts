// P3.2s generated proof (not product code): the tapered pod beside the faceted hull, rendered flat
// through a known camera; graph, lift and close by mirror_about with a belly through trace calls,
// then corner errors, seen creases kept, volume, and the body beside the true pod in 8 views.
//   node docs/plans/3d-replan/handover/P3.2s/gen-pod.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../../../src/core3d/ref/symmetry.ts";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../../../src/core3d/soft/geom.ts";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";
import {
  B,
  POD,
  podScene,
  polyMesh,
} from "../../../../../test/3d/ref/podscene.ts";
import {
  polyVolume,
  seenEdges,
} from "../../../../../test/3d/soft/polyhedra.ts";

type V3 = [number, number, number];
const [out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const state = await podScene(out);
let calls = 3; // open, points, camera inside podScene
const typed: string[] = [];
const call = async (c: Record<string, unknown>) => {
  calls++;
  const r = (await run(state, c)) as Record<string, unknown>;
  if (r.ok === false) throw new Error(JSON.stringify(r));
  return r;
};
await call({ op: "lines" });
const P = Object.values(POD.corners).map((p) => projectB(B, p)!);
const xs = P.map((p) => p[0]);
const ys = P.map((p) => p[1]);
const rect = [
  Math.round(Math.min(...xs) - 14),
  Math.round(Math.min(...ys) - 14),
  Math.round(Math.max(...xs) - Math.min(...xs) + 28),
  Math.round(Math.max(...ys) - Math.min(...ys) + 28),
];
const first = await call({ op: "facets", part: "pod", rect });
console.log(`graph: ${first.graph}`);
console.log(`dangling: ${first.dangling}`);
const line = Number(/\(line (\d+)\)/.exec(String(first.dangling))![1]);
typed.push(`line ${line}`);
const d = await call({ op: "facets", part: "pod", drop_lines: [line] });
console.log(`changed: ${(d.changed as string[]).join(" | ")}`);
const close = {
  mirror_about: {
    plane: { point: [2.2, 0, 0], normal: [1, 0, 0] },
    belly: { y: -1.17 },
  },
};
const r = await call({ op: "facets", part: "pod", close });
console.log(`body: ${Array.isArray(r.body) ? r.body.join("\n  ") : r.body}`);
const a = await call({ op: "facets", part: "pod", accept: true });
console.log(`trace calls: ${calls}; numbers typed: ${typed.join(", ")}`);
// solved frame: origin at the hull's rear top centre (0, 0.5, -3)
const sh = (p: V3): V3 => [p[0], p[1] - 0.5, p[2] + 3];
const L = JSON.parse(fs.readFileSync(String(a.file), "utf8")) as {
  facets: Record<string, { corners: Record<string, V3>; edges: string[][] }>;
};
const F = L.facets.pod;
const truth = Object.entries(POD.corners).map(([k, p]) => [k, sh(p)] as const);
const near = (q: V3) => {
  let best = { k: "", m: Infinity };
  for (const [k, p] of truth) {
    const m = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (m < best.m) best = { k, m };
  }
  return best;
};
const errs = Object.entries(F.corners).map(([n, q]) => ({ n, ...near(q) }));
errs.sort((x, y) => x.m - y.m);
console.log(
  `corner errors: ${errs.length} corners, median ${(errs[errs.length >> 1].m * 1000).toFixed(0)} mm, worst ${errs.at(-1)!.n} ${(errs.at(-1)!.m * 1000).toFixed(0)} mm`,
);
// a seen true edge is kept when the graph has an edge between the corners nearest its two ends
const of = new Map(errs.map((e) => [e.n, e.k]));
const have = new Set(
  F.edges.map(([u, v]) => [of.get(u), of.get(v)].sort().join("|")),
);
const seen = seenEdges(POD, B.P as V3);
const kept = seen.filter(([u, v]) => have.has([u, v].sort().join("|")));
console.log(`seen creases kept: ${kept.length} of ${seen.length}`);
const body = buildFacets("pod", L.facets.pod as never);
const vol = signedVolume(body.mesh.positions, body.mesh.triangles);
console.log(
  `volume: built ${vol.toFixed(3)} m3, true ${polyVolume(POD).toFixed(3)} m3`,
);
const s = await lookSheet(
  {
    positions: Float64Array.from(body.mesh.positions),
    indices: Uint32Array.from(body.mesh.triangles),
  },
  { tile: 700 },
);
fs.writeFileSync(path.join(out, "built-8views.png"), s.png);
const tm = polyMesh(POD);
const t = await lookSheet(
  {
    positions: Float64Array.from(tm.positions, (v, i) =>
      i % 3 === 1 ? v - 0.5 : i % 3 === 2 ? v + 3 : v,
    ),
    indices: tm.indices,
  },
  { tile: 700 },
);
fs.writeFileSync(path.join(out, "true-8views.png"), t.png);
if (typeof r.body_picture === "string")
  fs.copyFileSync(r.body_picture, path.join(out, "body-numbered.png"));
console.log(out);
