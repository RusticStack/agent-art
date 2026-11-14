// P3.3e diagnostic (not product code): how a seated body's foot lies on the body under it, before
// any seat. Builds the craft's bodies side by side, then for each body with `on` measures, along
// the vertical, the height of its foot over the body under it at the foot's own corners and at
// the corners of the body under the foot (where a panel skin folds between the foot's corners).
// Run: node docs/plans/3d-replan/handover/P3.3e/diag-seat.ts <doc> <views.json> <traces.json> <craft.json>
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  seatOn,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { RayGrid } from "../../../../../src/core3d/kernel/mesh/raygrid.ts";

const [docFile, viewsFile, tracesFile, craftFile] = process.argv.slice(2);
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec;
const variants: [string, CraftSpec][] = [["as stated", spec]];
// the same with the seated bodies unfaceted (is the seeded look after the base the cause?)
variants.push([
  "seated bodies without facets",
  {
    ...spec,
    bodies: spec.bodies.map((b) =>
      seatOn(b) ? { ...b, spec: { ...b.spec, facets: undefined } } : b,
    ),
  },
]);
for (const [label, sp] of variants) {
  // each seated body with the body under it, side by side (no seat, no join)
  for (const it of sp.bodies) {
    const on = seatOn(it);
    if (!on) continue;
    const pair = buildCraft(
      "c",
      {
        origin_px,
        ...sp,
        bodies: sp.bodies.filter((b) => b.name === on.on || b.name === it.name),
        join: false,
        compare: "none",
        walls: false,
      },
      { refs },
    );
    // regions tell the bodies apart in the side-by-side mesh
    const m = pair.mesh;
    const own = (n: string) => n.startsWith(`${it.name}:`);
    const pick = (keep: (n: string) => boolean) => {
      const tri: number[] = [];
      const reg: number[] = [];
      for (let t = 0; t < m.region.length; t++)
        if (keep(m.regions[m.region[t]].name)) {
          tri.push(
            m.triangles[t * 3],
            m.triangles[t * 3 + 1],
            m.triangles[t * 3 + 2],
          );
          reg.push(m.region[t]);
        }
      return {
        ...m,
        triangles: Uint32Array.from(tri),
        region: Uint32Array.from(reg),
      };
    };
    const seat = pick(own);
    const base = pick((n) => n.startsWith(`${on.on}:`));
    const g = new RayGrid(base, [0, -1, 0]);
    const P = seat.positions;
    const used = new Set(seat.triangles);
    const bins = { "<-0.02": 0, "-0.02..0": 0, "0..0.01": 0, ">0.01": 0 };
    let worst = -Infinity;
    for (const v of used) {
      const p: [number, number, number] = [
        P[v * 3],
        P[v * 3 + 1],
        P[v * 3 + 2],
      ];
      const h = g.height(p);
      if (h === null || h > 0.05) continue;
      worst = Math.max(worst, h);
      if (h < -0.0199) bins["<-0.02"]++;
      else if (h <= 0) bins["-0.02..0"]++;
      else if (h <= 0.01) bins["0..0.01"]++;
      else bins[">0.01"]++;
    }
    // the base's corners under the seated body: how far below the foot the skin there lies
    const fg = new RayGrid(seat, [0, 1, 0]);
    const B = base.positions;
    const under = { inside: 0, "0..0.01": 0, ">0.01": 0 };
    let deep = -Infinity;
    for (let i = 0; i < B.length; i += 3) {
      const q: [number, number, number] = [B[i], B[i + 1], B[i + 2]];
      const c = fg.cross(q);
      // the first crossing of the seated body above the corner (its foot)
      const up = c.filter((x) => x.t > -0.05 && x.enter);
      if (!up.length) continue;
      const t = up[0].t; // distance up from the base corner to the foot (negative: the foot is below)
      deep = Math.max(deep, t);
      if (t <= 0) under.inside++;
      else if (t <= 0.01) under["0..0.01"]++;
      else under[">0.01"]++;
    }
    console.log(
      `${label}: ${it.name} on ${on.on}: foot corners within 5 cm by height over ${on.on}: ${JSON.stringify(bins)}, highest ${worst.toFixed(4)} m; corners of ${on.on} under the foot by the foot's height over them: ${JSON.stringify(under)}, largest ${deep.toFixed(4)} m`,
    );
  }
}
