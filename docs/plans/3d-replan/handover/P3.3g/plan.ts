// P3.3g copy of the P3.3f plan picture script (faces coloured by their flat-face least angle).
// as panels; prints the reply's first lines and writes the plan layout as a picture (grey
// triangles, orange under 10 degrees, yellow under 15; hard lines red, station lines blue,
// columns green, rows violet, other soft lines brown).
// Run: node docs/plans/3d-replan/handover/P3.3g/plan.ts <out folder> [clean|noisy] [size] [strips true|false]
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";
import { handTracedRefs } from "../../../../../test/3d/ref/noisytrace.ts";
import type { V2 } from "../../../../../src/core3d/soft/planform-field.ts";
import { faceLeast } from "../../../../../src/core3d/soft/network.ts";

const out = process.argv[2] ?? "evidence/P3.3f/plan";
const noisy = process.argv[3] === "noisy";
const size = Number(process.argv[4] ?? 0.25);
const strips = process.argv[5] ? process.argv[5] === "true" : undefined;
fs.mkdirSync(out, { recursive: true });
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
};
if (strips !== undefined)
  (spec as { facets: Record<string, unknown> }).facets.strips = strips;
const t0 = Date.now();
const b = buildPlanform("body", spec as never, { refs });
console.log(`built in ${Date.now() - t0} ms`);
for (const l of b.report.filter((l) =>
  /^(planform|panels|strips|gap to|warning)/.test(l),
))
  console.log(l);
const chains = b.planform.plan.layout ?? [];
const scale = 160;
const { pts, tris } = b.planform.plan;
const xs = pts.map((p) => p[0]);
const zs = pts.map((p) => p[1]);
const x0 = Math.min(...xs) - 0.2;
const z1 = Math.max(...zs) + 0.2;
const W = Math.ceil((Math.max(...xs) - x0 + 0.2) * scale);
const H = Math.ceil((z1 - Math.min(...zs) + 0.2) * scale);
const P = (q: V2) =>
  `${((q[0] - x0) * scale).toFixed(1)},${((z1 - q[1]) * scale).toFixed(1)}`;
const h = (q: V2) => b.planform.heights(q[0], q[1]);
const ang3 = (t: number[]) => {
  let m = 180;
  for (const s of ["top", "bot"] as const) {
    const Q = t.map((i) => [pts[i][0], h(pts[i])[s], pts[i][1]]);
    for (let k = 0; k < 3; k++) {
      const o = Q[k];
      const u = Q[(k + 1) % 3].map((v, j) => v - o[j]);
      const w = Q[(k + 2) % 3].map((v, j) => v - o[j]);
      const l = Math.hypot(...u) * Math.hypot(...w);
      m = Math.min(
        m,
        l > 0
          ? (Math.acos(
              Math.max(
                -1,
                Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / l),
              ),
            ) *
              180) /
              Math.PI
          : 0,
      );
    }
  }
  return m;
};
const body: string[] = [];
// (P3.3g: coloured by the least angle of the flat face each triangle belongs to)
void ang3;
const fl = faceLeast(pts, tris as [number, number, number][], (i) => {
  const q = h(pts[i]);
  return [
    [pts[i][0], q.top, pts[i][1]],
    [pts[i][0], q.bot, pts[i][1]],
  ];
});
for (const [ti, t] of tris.entries()) {
  const a = fl[ti].deg;
  const fill = a < 10 ? "#f80" : a < 15 ? "#fd8" : "#eee";
  body.push(
    `<polygon points="${t.map((i) => P(pts[i])).join(" ")}" fill="${fill}" stroke="#888" stroke-width="1"/>`,
  );
}
const colours: Record<string, string> = {
  hard: "#d00",
  station: "#06f",
  column: "#0a0",
  row: "#a0f",
  soft: "#a60",
};
for (const c of chains) {
  const col = colours[c.kind];
  body.push(
    `<polyline points="${c.pts.map(P).join(" ")}" fill="none" stroke="${col}" stroke-width="2.5" opacity="0.8"/>`,
  );
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/>${body.join("")}</svg>`;
await sharp(Buffer.from(svg))
  .png()
  .toFile(path.join(out, `plan-${noisy ? "noisy" : "clean"}-${size}.png`));
