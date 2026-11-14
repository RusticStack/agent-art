// Proof script (not product code), item 6: the generated scene (faceted hull and two pods) through
// the facet lift. The side body pair: the far pod's graph, the near pod's graph lifted as a whole
// with the far one as its twin, merged, closed and built. The hull: its own twin across the centre
// plane, with the seeds an agent states. Corner errors against the true model, calls and typed
// numbers counted, 8 views of the built pod beside 8 views of the true pod.
//   node docs/plans/3d-replan/handover/P3.2p/gen-proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../../../src/core3d/ref/symmetry.ts";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../../../src/core3d/soft/geom.ts";
import { readMeshFile } from "../../../../../src/core3d/look/mesh.ts";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";
import { hullMesh } from "../../../../../test/3d/ref/hull.ts";
import { B, POD, podScene } from "../../../../../test/3d/ref/podscene.ts";
import { polyVolume } from "../../../../../test/3d/soft/polyhedra.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P3.2p";
fs.rmSync(path.join(out, "gen"), { recursive: true, force: true });
fs.mkdirSync(path.join(out, "gen"), { recursive: true });
const state = await podScene(path.join(out, "gen"));
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

// every call an agent makes, with the numbers it types (rects, line and corner numbers, heights)
let calls = 0;
let typed = 0;
async function call(c: Record<string, unknown>) {
  calls++;
  const { op: _op, part: _part, ...rest } = c;
  typed += (JSON.stringify(rest).match(/\d+(?:\.\d+)?/g) ?? []).length;
  const r = await run(state, c);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r;
}
const rectOf = (pts: V3[], pad = 14) => {
  const P = pts.map((p) => projectB(B, p)!);
  const xs = P.map((p) => p[0]);
  const ys = P.map((p) => p[1]);
  const x0 = Math.round(Math.min(...xs) - pad);
  const y0 = Math.round(Math.min(...ys) - pad);
  return [
    x0,
    y0,
    Math.round(Math.max(...xs) + pad) - x0,
    Math.round(Math.max(...ys) + pad) - y0,
  ];
};
const stats = (d: number[]) => {
  const s = d.slice().sort((a, b) => a - b);
  return `median ${(s[s.length >> 1] ?? NaN).toFixed(3)} m, worst ${(s[s.length - 1] ?? NaN).toFixed(3)} m over ${s.length} corners`;
};
// truth in the solved frame (origin at the hull's rear top centre)
const toSolved = (p: V3): V3 => [p[0], p[1] - 0.5, p[2] + 3];
const missTo = (truth: V3[]) => (p: V3) =>
  Math.min(
    ...truth.map((q) =>
      Math.hypot(Math.abs(p[0]) - Math.abs(q[0]), p[1] - q[1], p[2] - q[2]),
    ),
  );
const lifted = (lines: string[]) =>
  lines
    .map((l) => /^(\S+) \[([^\]]+)\] m/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1], at: m[2].split(",").map(Number) as V3 }));

// ---- the side body pair
await call({ op: "lines" });
const podPts = Object.values(POD.corners) as V3[];
await call({
  op: "facets",
  part: "podfar",
  rect: rectOf(podPts.map((p) => [-p[0], p[1], p[2]])),
  drop_lines: [12],
  join: [["c10", "c12"]],
});
const near = await call({
  op: "facets",
  part: "pod",
  rect: rectOf(podPts),
  drop_lines: [15],
  twin_part: "podfar",
  show3d: true,
});
fs.writeFileSync(
  path.join(out, "pod-reply.json"),
  JSON.stringify(near, null, 1),
);
const podCalls = calls;
const podTyped = typed;
const podMiss = missTo(podPts.map(toSolved));
const nearPts = lifted(near.corners as string[]);
say(`pod pair lift: ${near.lift}`);
say(
  `pod pair seeds: ${(near.seeds as string[]).length}; not seeds: ${((near.not_seeds ?? []) as string[]).length}`,
);
say(
  `pod pair corners (near and far graphs): ${stats(nearPts.map((p) => podMiss(p.at)))}`,
);
const acc = await call({ op: "facets", part: "pod", accept: true });
say(`merge: ${acc.merged}`);
const body = JSON.parse(fs.readFileSync(String(acc.file), "utf8")).facets.pod;
const merged = Object.values(body.corners as Record<string, V3>);
say(`merged pod corners: ${stats(merged.map(podMiss))}`);
const built = buildFacets("pod", { ...body, close: "hull_of_open_border" });
const vol = signedVolume(built.mesh.positions, built.mesh.triangles);
say(
  `built pod: closed ${built.mesh.check?.ok}, volume ${vol.toFixed(3)} m3 against ${polyVolume(POD).toFixed(3)} m3 true`,
);
say(
  `pod: ${podCalls} calls and ${podTyped} typed numbers to the lift, then 1 accept`,
);

// ---- the hull across the centre plane
const H = hullMesh();
const hullPts = H.ring.flat() as V3[];
// the lines inside the hull's outline (an agent reads them off the picture by number)
const store = JSON.parse(fs.readFileSync(state, "utf8")).lines;
const HP = hullPts.map((p) => projectB(B, p)!);
const outline = (() => {
  const pts = HP.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: number[][] = [];
  const up: number[][] = [];
  for (const p of pts) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0)
      lo.pop();
    lo.push(p);
  }
  for (const p of pts.slice().reverse()) {
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0)
      up.pop();
    up.push(p);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
})();
const inside = (p: number[]) =>
  outline.every((a, i) => {
    const b = outline[(i + 1) % outline.length];
    return (
      ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) /
        Math.hypot(b[0] - a[0], b[1] - a[1]) >=
      -4
    );
  });
const hullLines = (store.lines as { n: number; a: number[]; b: number[] }[])
  .filter((l) => inside(l.a) && inside(l.b))
  .map((l) => l.n);
const c0 = calls;
const t0 = typed;
const h0 = await call({
  op: "facets",
  part: "hull",
  rect: rectOf(hullPts),
  lines: hullLines,
  twin_part: "hull",
});
say(`hull alone: ${h0.lift}`);
// the ridge ends lie on the centre plane; the crown chines' ends pair across it
const h = await call({
  op: "facets",
  part: "hull",
  seeds: {
    c2: { plane: "centre" },
    c9: { plane: "centre" },
    c3: { twin: "hull.c1" },
    c11: { twin: "hull.c8" },
  },
  show3d: true,
});
const hullMiss = missTo(hullPts.map(toSolved));
const hp = lifted(h.corners as string[]);
say(`hull lift: ${h.lift}`);
say(`hull corners fixed: ${stats(hp.map((p) => hullMiss(p.at)))}`);
say(`hull: ${calls - c0} calls, ${typed - t0} typed numbers`);
say(`in all: ${calls} calls, ${typed} typed numbers`);

// ---- 8 views: the built pod and the true pod
const obj = (pos: ArrayLike<number>, tris: ArrayLike<number>) => {
  const s: string[] = [];
  for (let i = 0; i < pos.length; i += 3)
    s.push(`v ${pos[i]} ${pos[i + 1]} ${pos[i + 2]}`);
  for (let i = 0; i < tris.length; i += 3)
    s.push(`f ${tris[i] + 1} ${tris[i + 1] + 1} ${tris[i + 2] + 1}`);
  return s.join("\n") + "\n";
};
const names = Object.keys(POD.corners);
const tpos = names.flatMap((n) => toSolved(POD.corners[n] as V3));
const ttri: number[] = [];
for (const f of POD.faces) {
  const v = f.map((k) => names.indexOf(k));
  for (let i = 1; i + 1 < v.length; i++) ttri.push(v[0], v[i], v[i + 1]);
}
const files: [string, string][] = [
  ["pod-built", obj(built.mesh.positions, built.mesh.triangles)],
  ["pod-true", obj(tpos, ttri)],
];
for (const [name, text] of files) {
  const f = path.join(out, `${name}.obj`);
  fs.writeFileSync(f, text);
  const s = await lookSheet(readMeshFile(f), { tile: 700 });
  fs.writeFileSync(path.join(out, `${name}.png`), s.png);
  say(`sheet: ${path.resolve(out, `${name}.png`)}`);
}
for (const k of ["picture", "model_picture"])
  if (near[k]) say(`pod pair ${k}: ${path.resolve(String(near[k]))}`);
for (const k of ["picture", "model_picture"])
  if (h[k]) say(`hull ${k}: ${path.resolve(String(h[k]))}`);
fs.writeFileSync(path.join(out, "gen-proof.txt"), log.join("\n") + "\n");
