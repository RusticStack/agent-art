// The faceted planform skin's plan layout as a picture: triangles grey, hard edges red, triangles
// under 10 degrees (3D) filled orange. Run: node plan-svg.ts <out.png> [size]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import {
  planformReferences,
  planformSpec,
} from "../../../../../test/3d/soft/planformcraft.ts";
import type { V2 } from "../../../../../src/core3d/soft/planform-field.ts";

export async function planPicture(
  b: ReturnType<typeof buildPlanform>,
  out: string,
  scale = 160,
) {
  const { pts, tris, hard } = b.planform.plan;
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
  for (const t of tris) {
    const a = ang3(t);
    const fill = a < 10 ? "#f80" : a < 15 ? "#fd8" : "#eee";
    body.push(
      `<polygon points="${t.map((i) => P(pts[i])).join(" ")}" fill="${fill}" stroke="#666" stroke-width="1"/>`,
    );
  }
  for (const [u, v] of hard)
    body.push(
      `<line x1="${P(pts[u]).split(",")[0]}" y1="${P(pts[u]).split(",")[1]}" x2="${P(pts[v]).split(",")[0]}" y2="${P(pts[v]).split(",")[1]}" stroke="#d00" stroke-width="3"/>`,
    );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/>${body.join("")}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(out);
}

if (process.argv[1]?.endsWith("plan-svg.ts")) {
  const out = process.argv[2] ?? "evidence/P3.3d/plan.png";
  const size = Number(process.argv[3] ?? 0.25);
  const { refs } = planformReferences(
    fs.mkdtempSync(path.join(os.tmpdir(), "plan-")),
  );
  const b = buildPlanform("body", planformSpec({ size }) as never, { refs });
  console.log(b.report[0]);
  await planPicture(b, out);
}
