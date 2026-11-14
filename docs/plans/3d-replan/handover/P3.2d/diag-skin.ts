// Where the thin triangles of a structured skin lie: the sweep case of the test, by index.
//   node docs/plans/3d-replan/handover/P3.2d/diag-skin.ts <case> <size>
import { facetSkinSpec } from "../../../../../src/core3d/soft/facet-skin.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { rng } from "../../../../../src/core3d/kernel/mesh/seeded-util.ts";

const want = Number(process.argv[2] ?? 0);
const wantSize = Number(process.argv[3] ?? 0.08);
const r = rng(7);
const kinds = ["flat", "point", "dome"] as const;
for (let i = 0; i < 40; i++) {
  const count = 2 + Math.floor(r() * 3);
  const sections = Array.from({ length: count }, (_, j) => {
    const w = 0.3 + r() * 0.6;
    const h = 0.25 + r() * 0.5;
    const shape = r() < 0.6 ? "rect" : r() < 0.5 ? "ellipse" : "superellipse";
    return {
      at: (j * (j + 1)) / 2 + j * 0.4 * r(),
      shape: shape as "rect" | "ellipse" | "superellipse",
      w,
      h,
      round: shape === "rect" ? r() * 0.4 * Math.min(w, h) : undefined,
      n: 3 + r() * 3,
      offset: [0, (r() - 0.5) * 0.1] as [number, number],
    };
  });
  const spec: SkinSpec = {
    between: r() < 0.5 ? "ruled" : "smooth",
    sections,
    ends: { start: kinds[Math.floor(r() * 3)], end: kinds[Math.floor(r() * 3)] },
    detail: 0.03,
  };
  for (const size of [0.08, 0.25, 0.6]) {
    const un = r() * 0.6;
    if (i !== want || size !== wantSize) continue;
    try { buildSkin(`s${i}`, spec); console.log("dense skin valid"); } catch (e) { console.log("dense skin refused:", String(e).slice(0, 160)); }
    const f = facetSkinSpec(`s${i}`, spec, { size, unevenness: un, seed: i });
    console.log(JSON.stringify(spec.ends), spec.between, sections.map((s) => s.shape).join(","), f.report.summary, f.report.underMinAngle);
    const m = f.mesh;
    const P = m.positions;
    const T = m.triangles;
    const p = (v: number) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const ang = (a: number[], b: number[], c: number[]) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180) / Math.PI;
    };
    const byRegion = new Map<string, number>();
    for (let t = 0; t < T.length / 3; t++) {
      const [a, b, c] = [p(T[t * 3]), p(T[t * 3 + 1]), p(T[t * 3 + 2])];
      const A = [ang(a, b, c), ang(b, c, a), ang(c, a, b)];
      if (Math.min(...A) >= 12) continue;
      const name = m.regions[m.region[t]].name;
      byRegion.set(name, (byRegion.get(name) ?? 0) + 1);
      if ((byRegion.get(name) ?? 0) <= 2)
        console.log(name, A.map((x) => x.toFixed(1)).join("/"), [a, b, c].map((q) => q.map((x) => x.toFixed(3)).join(",")).join(" | "));
    }
    console.log([...byRegion].join("; "));
  }
}
