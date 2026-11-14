// Diagnostic: where the faceted planform skin's small-angle triangles lie.
// Run: node docs/plans/3d-replan/handover/P3.3d/diag.ts <out> [size] [box|sculpt|plain] [rows, e.g. 0.12,0.45,1]
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "evidence/P3.3d/diag";
const size = Number(process.argv[3] ?? 0.25);
const box = process.argv[4] === "box";
const sculpt = process.argv[4] === "sculpt";
const { refs } = planformReferences(
  path.join(out, box ? "refs-box" : "refs"),
  truthBody({ box }),
);
const spec = {
  ...planformSpec({ size }),
  ...(box ? { sections: [{ name: "pod", span: "top_pod", ...BOX }] } : {}),
  ...(sculpt ? { sculpt: sculptSpec() } : {}),
  ...(process.argv[5]
    ? { edge_rows: process.argv[5].split(",").map(Number) }
    : {}),
};
const b = buildPlanform("body", spec as never, { refs });
console.log(b.report[0]);
const P = b.mesh.positions;
const T = b.mesh.triangles;
const R = b.mesh.region;
const names = b.mesh.regions.map((r) => r.name);
const ang = (a: number, b2: number, c: number) => {
  const u = [0, 1, 2].map((k) => P[b2 * 3 + k] - P[a * 3 + k]);
  const v = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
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
const bad: string[] = [];
const byReg: Record<string, number> = {};
for (let t = 0; t < T.length; t += 3) {
  const [a, b2, c] = [T[t], T[t + 1], T[t + 2]];
  const m = Math.min(ang(a, b2, c), ang(b2, c, a), ang(c, a, b2));
  if (m < 10) {
    const nm = names[R[t / 3]];
    byReg[nm] = (byReg[nm] ?? 0) + 1;
    if (P[a * 3] >= 0 && bad.length < 60)
      bad.push(
        `${m.toFixed(2)} ${nm} ${[a, b2, c]
          .map(
            (v) =>
              `(${[0, 1, 2].map((k) => P[v * 3 + k].toFixed(2)).join(",")})`,
          )
          .join(" ")}`,
      );
  }
}
console.log(byReg);
console.log(bad.join("\n"));
