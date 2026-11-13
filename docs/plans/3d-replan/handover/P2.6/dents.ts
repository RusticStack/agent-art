// P2.6 item 6: are the dents on the grip's curved faces at the rib ends in the solid or in the
// triangles drawn for the sheet? Builds the P2.3 grip with 12 raked ribs, meshes it as the sheet
// does (0.1 mm), and per triangle of the grip's curved faces compares (a) the triangle's normal
// with the exact surface normal at its centre, and (b) the exact normals of triangles that share
// an edge. A dent in the solid shows in (b); a dent in the triangles shows in (a) only.
// Run: node docs/plans/3d-replan/handover/P2.6/dents.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { applyPattern } from "../../../../../src/core3d/hard/patterns.ts";
import { formKinds } from "../../../../../src/core3d/hard/forms.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import type { Vec3 } from "../../../../../src/core3d/backends/cad.ts";

const cad = await loadCad();
const grip = formKinds(cad).body({
  op: { id: "grip", kind: "body", inputs: [] },
  params: {
    along: "y",
    stations: [
      { at: 0, name: "low", section: { rect: [0.026, 0.05], corner: { fillet: 0.006 } } },
      { at: 0.11, name: "high", section: { rect: [0.03, 0.036], corner: { fillet: 0.006 } } },
    ],
  },
  inputs: [],
} as never).value as Part;
const face = grip.names().find((n) => n.endsWith(".right"))!;
applyPattern(cad, grip, "ribs", { on: face, preset: "ribs", count: 12, angle: 20, width: 0.0025, height: 0.0015 });

const names = grip.names();
for (const tol of [0.0001, 0.00002]) {
  const m = grip.mesh(tol, 0.2);
  const P = m.positions;
  const T = m.triangles;
  const v = (i: number): Vec3 => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!];
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cr = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const un = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const ang = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
  const tri: { n: Vec3; ex: Vec3; c: Vec3; face: number }[] = [];
  let worstA = 0;
  let worstAt: Vec3 = [0, 0, 0];
  const nT = T.length / 3;
  for (let t = 0; t < nT; t++) {
    const fi = m.faceOfTriangle[t]!;
    const name = names[fi]!;
    if (!name.startsWith("grip:") || name.includes("cap")) { tri.push(null as never); continue; }
    const a = v(T[3 * t]!), b = v(T[3 * t + 1]!), c = v(T[3 * t + 2]!);
    const n = un(cr(sub(b, a), sub(c, a)));
    const ctr: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const on = grip.onFace(name, ctr, n);
    const ex = on ? on.normal : n;
    const d = ang(n, ex);
    if (d > worstA) { worstA = d; worstAt = ctr; }
    tri.push({ n, ex, c: ctr, face: fi });
  }
  // exact normals across shared edges (same face only): the solid's own smoothness
  const edges = new Map<string, number[]>();
  for (let t = 0; t < nT; t++) {
    if (!tri[t]) continue;
    for (let k = 0; k < 3; k++) {
      const i = T[3 * t + k]!, j = T[3 * t + ((k + 1) % 3)]!;
      const key = i < j ? `${i},${j}` : `${j},${i}`;
      edges.set(key, [...(edges.get(key) ?? []), t]);
    }
  }
  let worstS = 0, worstTri = 0;
  for (const [, ts] of edges) {
    if (ts.length !== 2) continue;
    const [p, q] = ts.map((t) => tri[t]!);
    if (p.face !== q.face) continue;
    const dist = Math.hypot(...sub(p.c, q.c)) || 1e-9;
    worstS = Math.max(worstS, ang(p.ex, q.ex) / (dist * 1000)); // degrees per mm, exact
    worstTri = Math.max(worstTri, ang(p.n, q.n) / (dist * 1000)); // degrees per mm, triangles
  }
  const count = (lim: number) => tri.filter((x) => x && ang(x.n, x.ex) > lim).length;
  console.log(
    `tolerance ${tol} m: ${nT} triangles; triangle vs exact normal: worst ${worstA.toFixed(2)} deg at (${worstAt.map((x) => x.toFixed(4)).join(", ")}) m, ${count(5)} triangles over 5 deg, ${count(2)} over 2 deg; turn between neighbours per mm: exact surface ${worstS.toFixed(2)} deg, triangles ${worstTri.toFixed(2)} deg`,
  );
}
const ms = grip.measure();
console.log(`solid: closed ${ms.closed}, ${ms.solids} solid`);
