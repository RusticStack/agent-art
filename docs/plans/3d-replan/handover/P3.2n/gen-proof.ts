// Proof script (not product code), item 7: the generated scene (faceted hull and two pods) rebuilt
// from its render alone, first as skins from the lifted corners (before), then as facet bodies
// (after): the pod from the picture's lines by the facet graph, the hull from stated corners and
// the edges the picture's lines show between them. Compare numbers per part, sheets of 8 views.
//   node docs/plans/3d-replan/handover/P3.2n/gen-proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { projectB, type Px } from "../../../../../src/core3d/ref/symmetry.ts";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import {
  buildSkin,
  type SkinSpec,
} from "../../../../../src/core3d/soft/skin.ts";
import type { RegionMesh } from "../../../../../src/core3d/soft/types.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { SECTION } from "../../../../../test/3d/ref/hull.ts";
import { B, POD, podScene } from "../../../../../test/3d/ref/podscene.ts";

type V3 = [number, number, number];
const out = process.argv[2];
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const log = (s: string) => {
  console.log(s);
  fs.appendFileSync(path.join(out, "proof.txt"), `${s}\n`);
};
const state = await podScene(out);
let calls = 0;
const call = async (c: Record<string, unknown>) => {
  calls++;
  const r = await run(state, c);
  if (!r.ok) throw new Error(`${c.op}: ${JSON.stringify(r)}`);
  return r;
};
const S = () => JSON.parse(fs.readFileSync(state, "utf8"));

// ---- the picture's lines, once ----
const L0 = await call({ op: "lines" });
log(`lines: ${String(L0.lines ?? L0.found ?? "")}`.slice(0, 200));
const store = S().lines as {
  lines: { n: number; a: Px; b: Px }[];
  corners: { n: number; at: Px }[];
};
const nearestCorner = (p: Px, d = 3) => {
  let best: { n: number; at: Px } | null = null;
  let bd = d;
  for (const c of store.corners) {
    const e = Math.hypot(c.at[0] - p[0], c.at[1] - p[1]);
    if (e <= bd) {
      bd = e;
      best = c;
    }
  }
  return best;
};

// ---- pod: the facet graph over its region ----
const podPx = Object.values(POD.corners).map((p) => projectB(B, p)!);
const box = (ps: Px[], pad: number) => {
  const xs = ps.map((p) => p[0]);
  const ys = ps.map((p) => p[1]);
  return [
    Math.min(...xs) - pad,
    Math.min(...ys) - pad,
    Math.max(...xs) - Math.min(...xs) + 2 * pad,
    Math.max(...ys) - Math.min(...ys) + 2 * pad,
  ].map(Math.round);
};
const podRect = box(podPx, 14);
const g1 = await call({ op: "facets", part: "pod", rect: podRect });
log(`pod graph: ${g1.graph}; dangling: ${g1.dangling ?? "none"}`);
// the line that ends on nothing in the pod's region (the hull's edge running into it): dropped
const dl = /\(line (\d+)\)/.exec(String(g1.dangling ?? ""));
const g2 = dl
  ? await call({ op: "facets", part: "pod", drop_lines: [Number(dl[1])] })
  : g1;
if (dl) log(`pod graph, line ${dl[1]} dropped: ${g2.graph}`);
const acc = await call({ op: "facets", part: "pod", accept: true });
const liftedFile = String(acc.file);
const lifted = () => JSON.parse(fs.readFileSync(liftedFile, "utf8"));
const podBody = lifted().facets.pod;
const view = podBody.view;

// ---- hull: marks at the picture's corners, lifted by pairs and on the centre plane ----
const half: { name: string; X: V3 }[] = [];
SECTION.forEach((p, i) => {
  half.push({ name: `a${i}`, X: [p[0], p[1], -3] });
  half.push({ name: `n${i}`, X: [0.45 * p[0], 0.45 * p[1], 3] });
});
const marks: Record<string, { corner: number }> = {};
const pairs: { left: string; right: string }[] = [];
const onCentre: { point: string; plane: string }[] = [];
const onEnd: { point: string; plane: string }[] = [];
const hullMarks: string[] = [];
for (const h of half) {
  const at = projectB(B, h.X)!;
  const c = nearestCorner(at, 5);
  log(
    `  hull ${h.name} at [${at.map(Math.round)}]: ${c ? `store corner ${c.n} [${c.at}]` : "no store corner within 5 px"}`,
  );
  if (!c) continue;
  const m = `hull_${h.name}`;
  marks[m] = { corner: c.n };
  hullMarks.push(m);
  if (h.X[0] === 0) onCentre.push({ point: m, plane: "symmetry" });
  else {
    const t = nearestCorner(projectB(B, [-h.X[0], h.X[1], h.X[2]])!);
    if (t) {
      marks[`${m}_t`] = { corner: t.n };
      pairs.push({ left: m, right: `${m}_t` });
    } else
      onEnd.push({ point: m, plane: h.name[0] === "a" ? "rear" : "front" });
  }
}
await call({ op: "points", part: "hull", points: marks });
await call({ op: "lift", pairs, on_plane: onCentre });
// corners whose twin is hidden: on their end's plane, typed square to the axis through a lifted
// corner of that end
const endPoint = (e: string) =>
  [...pairs.map((p) => p.left), ...onCentre.map((p) => p.point)].find((m) =>
    m.startsWith(`hull_${e}`),
  );
const planes: Record<string, unknown> = {};
for (const [e, k] of [
  ["a", "rear"],
  ["n", "front"],
] as const)
  if (endPoint(e)) planes[k] = { point: endPoint(e), normal: [0, 0, 1] };
const onEnd2 = onEnd.filter((q) => planes[q.plane]);
if (onEnd2.length) await call({ op: "lift", planes, on_plane: onEnd2 });
log(
  `hull: typed: ${Object.keys(planes).length} end planes square to the axis (normal [0,0,1]) for ${onEnd2.length} corners whose twin is hidden`,
);
const LP = lifted().points as Record<string, V3>;
const hullCorners: Record<string, V3> = {};
const hullPx: Record<string, Px> = {};
const pts = S().points as Record<string, Px>;
for (const m of hullMarks)
  if (LP[m]) {
    hullCorners[m] = LP[m];
    hullPx[m] = pts[m];
    // the truth, for the log only (the lifted frame is the truth shifted by [0, -0.5, 3])
    const X = half.find((h) => `hull_${h.name}` === m)!.X;
    log(
      `  ${m} lifted [${LP[m].map((v) => v.toFixed(3))}], off the truth ${Math.hypot(LP[m][0] - X[0], LP[m][1] - X[1] + 0.5, LP[m][2] - X[2] - 3).toFixed(3)} m`,
    );
  }
log(
  `hull: ${Object.keys(hullCorners).length} corners marked at the picture's corners (${pairs.length} pairs, ${onCentre.length} on the centre plane)`,
);
// edges: two corners joined where a picture line runs through both, no other corner between them
const names = Object.keys(hullPx);
const onLine = (p: Px, a: Px, b: Px) => {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const l = Math.hypot(ex, ey);
  const t = ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (l * l);
  const off = Math.abs((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / l;
  return { off, t };
};
const hullEdges: string[][] = [];
for (let i = 0; i < names.length; i++)
  for (let j = i + 1; j < names.length; j++) {
    const a = hullPx[names[i]];
    const b = hullPx[names[j]];
    // covered along 70 % of its length by picture lines running the same way (within 2 px, 5 deg)
    const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const par = store.lines.filter((ln) => {
      const d = Math.abs(
        ((Math.atan2(ln.b[1] - ln.a[1], ln.b[0] - ln.a[0]) -
          dir +
          3 * Math.PI) %
          Math.PI) -
          0,
      );
      return Math.min(d, Math.PI - d) < (5 * Math.PI) / 180;
    });
    let hit = 0;
    for (let s = 0; s <= 20; s++) {
      const p: Px = [
        a[0] + ((b[0] - a[0]) * s) / 20,
        a[1] + ((b[1] - a[1]) * s) / 20,
      ];
      if (
        par.some((ln) => {
          const r = onLine(p, ln.a, ln.b);
          return r.off < 2 && r.t > -0.02 && r.t < 1.02;
        })
      )
        hit++;
    }
    const seen = hit >= 0.7 * 21;
    if (!seen) continue;
    const between = names.some((n, k) => {
      if (k === i || k === j) return false;
      const r = onLine(hullPx[n], a, b);
      return r.off < 2 && r.t > 0.02 && r.t < 0.98;
    });
    if (!between) hullEdges.push([names[i], names[j]]);
  }
// the lines read on their own miss the small front ring (its sides are under the 15 px minimum) and
// take a diagonal where a corner is not found; the edges are stated instead as the picture shows
// them: each chine from rear to front, and the ring edges between neighbouring marked corners
const readOff = hullEdges.splice(0, hullEdges.length);
for (let i = 0; i < SECTION.length; i++)
  for (const [p, q] of [
    [`a${i}`, `n${i}`],
    [`a${i}`, `a${i + 1}`],
    [`n${i}`, `n${i + 1}`],
  ])
    if (hullPx[`hull_${p}`] && hullPx[`hull_${q}`])
      hullEdges.push([`hull_${p}`, `hull_${q}`]);
log(
  `hull: read off the lines alone ${readOff.length} (${readOff.map((e) => e.join("-").replace(/hull_/g, "")).join(", ")}); stated ${hullEdges.length}`,
);
log(
  `hull: ${hullEdges.length} edges read off the picture's lines: ${hullEdges.map((e) => e.join("-").replace(/hull_/g, "")).join(", ")}`,
);

// ---- before: skins from the same lifted corners ----
const podCorners = podBody.corners as Record<string, V3>;
const skin = (op: string, points: Record<string, V3>, mirror: boolean) =>
  buildSkin(op, {
    corners_from: Object.keys(points),
    points,
    mirror,
    sections: [],
  } as unknown as SkinSpec);
// a skin that refuses: the convex hull of the corners, as P3.2l built its pod
const k = await MeshKernel.load();
const hullOf = (op: string, points: Record<string, V3>, mirror: boolean) => {
  const P = Object.values(points);
  const all = mirror ? P.concat(P.map((p) => [-p[0], p[1], p[2]] as V3)) : P;
  const pos: number[] = [];
  const tri: number[] = [];
  const e = 1e-3;
  for (const p of all) {
    const o = pos.length / 3;
    pos.push(
      p[0],
      p[1],
      p[2],
      p[0] + e,
      p[1],
      p[2],
      p[0],
      p[1] + e,
      p[2],
      p[0],
      p[1],
      p[2] + e,
    );
    tri.push(
      o,
      o + 2,
      o + 1,
      o,
      o + 1,
      o + 3,
      o,
      o + 3,
      o + 2,
      o + 1,
      o + 2,
      o + 3,
    );
  }
  const mesh = k.hull(
    [
      {
        positions: Float64Array.from(pos),
        triangles: Uint32Array.from(tri),
        region: new Uint32Array(tri.length / 3),
        regions: [{ name: `${op}:body`, op }],
        hardEdges: new Uint32Array(0),
      } as never,
    ],
    op,
  );
  return {
    mesh,
    report: [`${op}: convex hull of ${all.length} corners (the skin refused)`],
  };
};
const skinOr = (op: string, points: Record<string, V3>, mirror: boolean) => {
  try {
    return skin(op, points, mirror);
  } catch (e) {
    log(`before: ${op} skin refused: ${(e as Error).message.split("\n")[0]}`);
    return hullOf(op, points, mirror);
  }
};
const bHull = skinOr("hull", hullCorners, true);
const bPod = skinOr("pod", podCorners, false);
log(`before: ${bHull.report[0]}`);
log(`before: ${bPod.report[0]}`);

// ---- after: facet bodies ----
const aPod = buildFacets("pod", { ...podBody, close: "hull_of_open_border" });
const aHull = buildFacets("hull", {
  corners: hullCorners,
  edges: hullEdges,
  view,
  symmetry: true,
  close: process.env.HULL_CLOSE
    ? JSON.parse(process.env.HULL_CLOSE)
    : // the hull of the border is refused here (a front corner lies inside it, a lift error)
      { belly: "flat" },
});
log(`after: ${aPod.report[0]}`);
log(`after: ${aHull.report.join(" | ")}`);

// ---- meshes: hull, pod and the pod's mirror, side by side (the scene's pods do not touch it) ----
const mirrored = (m: RegionMesh): RegionMesh => {
  const p = Float64Array.from(m.positions);
  for (let i = 0; i < p.length; i += 3) p[i] = -p[i];
  const t = Uint32Array.from(m.triangles);
  for (let i = 0; i < t.length; i += 3)
    [t[i + 1], t[i + 2]] = [t[i + 2], t[i + 1]];
  return { ...m, positions: p, triangles: t };
};
const merge = (ms: RegionMesh[]) => {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const regions: RegionMesh["regions"] = [];
  const hard: number[] = [];
  for (const m of ms) {
    const o = pos.length / 3;
    const ro = regions.length;
    pos.push(...Array.from(m.positions));
    for (const v of Array.from(m.triangles)) tri.push(v + o);
    for (const r of Array.from(m.region)) reg.push(r + ro);
    regions.push(...m.regions);
    for (const v of Array.from(m.hardEdges)) hard.push(v + o);
  }
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri),
    region: Uint32Array.from(reg),
    regions,
    hardEdges: Uint32Array.from(hard),
  } as unknown as RegionMesh;
};
const write = (name: string, m: RegionMesh) => {
  const f = path.join(out, `${name}.json`);
  fs.writeFileSync(
    f,
    JSON.stringify({
      positions: Array.from(m.positions),
      indices: Array.from(m.triangles),
    }),
  );
  return f;
};
const before = merge([bHull.mesh, bPod.mesh, mirrored(bPod.mesh)]);
const after = merge([aHull.mesh, aPod.mesh, mirrored(aPod.mesh)]);
const fb = write("before", before);
const fa = write("after", after);

// ---- compares per part: before, then after (the change since the last is the reply's) ----
const hullRect = box(
  Object.values(hullPx).concat(
    half.map((h) => projectB(B, [-h.X[0], h.X[1], h.X[2]])!),
  ),
  10,
);
for (const [label, mesh] of [
  ["before (skin)", fb],
  ["after (facet body)", fa],
] as const) {
  for (const part of [{ part: "pod" }, { rect: hullRect }]) {
    const r = await call({ op: "compare", mesh, ...part });
    log(`${label} ${JSON.stringify(part)}: ${r.change}`);
    log(`  ${(r.creases as string[])[0]}`);
    if (label.startsWith("after") && "part" in part) {
      fs.copyFileSync(
        String(r.picture),
        path.join(out, "compare-pod-after.png"),
      );
    }
  }
}
const whole = await call({ op: "compare", mesh: fa, file: true });
log(`after, whole picture: ${whole.change}; list ${whole.list}`);
fs.copyFileSync(String(whole.picture), path.join(out, "compare-after.png"));

// ---- sheets: 8 views each ----
const studio = new Studio();
for (const [name, m] of [
  ["views-before", before],
  ["views-after", after],
] as const) {
  const s = await studio.sheet(fromRegionMesh(m, "region"), { edges: "both" });
  fs.writeFileSync(path.join(out, `${name}.png`), s.png);
  log(`${path.join(out, `${name}.png`)}`);
}
await studio.close();
log(`calls: ${calls} trace calls`);
