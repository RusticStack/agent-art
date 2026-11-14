// P3.3e diagnostic (not product code): the panel build of the generated box-pod craft with
// sections and sculpting, clean and hand-traced: the first reply lines, the triangles under 10
// degrees and the places where the panels leave the smooth skin most (sampled on a fine grid).
// Run: node docs/plans/3d-replan/handover/P3.3e/diag-panels.ts <out> [clean|noisy] [size]
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { RayGrid } from "../../../../../src/core3d/kernel/mesh/raygrid.ts";
import { nearestOnMesh } from "../../../../../src/core3d/soft/weld.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";
import { handTracedRefs } from "../../../../../test/3d/ref/noisytrace.ts";

const out = process.argv[2] ?? "evidence/P3.3e/diag";
const noisy = process.argv[3] === "noisy";
const size = Number(process.argv[4] ?? 0.25);
const { refs: clean } = planformReferences(
  path.join(out, "refs"),
  truthBody({ box: true, sculpt: true }),
);
const refs = noisy ? handTracedRefs(clean, 7) : clean;
const spec = {
  ...planformSpec({ size }),
  sections: [{ name: "pod", span: "top_pod", ...BOX }],
  sculpt: sculptSpec(),
  fair: !noisy,
  ...(process.argv[5]
    ? { edge_rows: process.argv[5].split(",").map(Number) }
    : {}),
};
const t0 = Date.now();
const b = buildPlanform("body", spec as never, { refs });
console.log(`built in ${Date.now() - t0} ms`);
for (const l of b.report.filter((l) => /^(planform|panels|warning)/.test(l)))
  console.log(l);
const P = b.mesh.positions;
const T = b.mesh.triangles;
const names = b.mesh.regions.map((r) => r.name);
const ang = (a: number, c: number, d: number) => {
  const u = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
  const v = [0, 1, 2].map((k) => P[d * 3 + k] - P[a * 3 + k]);
  const l = Math.hypot(...u) * Math.hypot(...v);
  return l > 0
    ? (Math.acos(
        Math.max(
          -1,
          Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / l),
        ),
      ) *
        180) /
        Math.PI
    : 0;
};
for (let t = 0; t < T.length; t += 3) {
  const [a, c, d] = [T[t], T[t + 1], T[t + 2]];
  const m = Math.min(ang(a, c, d), ang(c, d, a), ang(d, a, c));
  if (m < 10 && P[a * 3] >= -1e-9)
    console.log(
      `thin ${m.toFixed(2)} deg ${names[b.mesh.region[t / 3]]} ${[a, c, d]
        .map(
          (v) => `(${[0, 1, 2].map((k) => P[v * 3 + k].toFixed(3)).join(",")})`,
        )
        .join(" ")}`,
    );
}
// the gap to the smooth skin: from points of the smooth skin (top and bottom, +x half, a 4 cm
// grid) the nearest distance to the panels, by part of the plan
const down = new RayGrid(b.mesh, [0, -1, 0]);
const pts: { p: [number, number, number]; at: string }[] = [];
for (let x = 0.005; x < 3.6; x += 0.04)
  for (let z = -4.6; z < 6.1; z += 0.04) {
    const h = b.planform.heights(x, z);
    if (!(h.top - h.bot > 0.005) || down.cross([x, 50, z]).length < 2) continue;
    pts.push(
      { p: [x, h.top, z], at: "top" },
      { p: [x, h.bot, z], at: "bottom" },
    );
  }
const part = (z: number, x: number) =>
  z > 3 ? "nose" : z < -3.3 && x < 1.05 ? "tail" : x > 2.4 ? "pods" : "middle";
const by: Record<
  string,
  { n: number; over3: number; worst: number; at: string }
> = {};
const all: { g: number; at: string }[] = [];
for (const q of pts) {
  const g = nearestOnMesh(b.mesh, q.p).d;
  const k = part(q.p[2], q.p[0]);
  const e = (by[k] ??= { n: 0, over3: 0, worst: 0, at: "" });
  e.n++;
  if (g > 0.03) e.over3++;
  const where = `[${q.p.map((v) => v.toFixed(2)).join(", ")}] ${q.at}`;
  if (g > e.worst) ((e.worst = g), (e.at = where));
  all.push({ g, at: where });
}
for (const [k, e] of Object.entries(by))
  console.log(
    `${k}: ${e.n} places, ${e.over3} over 0.03 m, largest ${e.worst.toFixed(3)} m at ${e.at}`,
  );
all.sort((p, q) => q.g - p.g);
console.log(
  all
    .slice(0, 10)
    .map((w) => `gap ${w.g.toFixed(3)} m at ${w.at}`)
    .join("\n"),
);
