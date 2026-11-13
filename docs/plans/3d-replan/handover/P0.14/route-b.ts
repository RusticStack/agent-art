// P0.14 route B: facets stated directly. Not product code.
// Each long facet border (spine, deck line, upper chine, wing lines, lower chine, keel line, keel) is a row
// of corner points at its own stations along the length. Neighbouring rows are zipped into triangles,
// so the stations decide where the facet borders run. No reduction step.
// Run: node docs/plans/3d-replan/handover/P0.14/route-b.ts <privateDir> <evidenceDir>...

import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { Builder, SLICE, sectionKeys, world, orientOutward, facetStats, sheets } from "./common.ts";
import type { V3 } from "./common.ts";

/** Stations (metres back from the tip) per row. Staggered between rows so triangles alternate. */
export const ROWS_B: Record<string, number[]> = {
  spine: [0, 3.0, 6.5, SLICE],
  deck: [0, 1.6, 4.6, 8.0, SLICE],
  chine: [0, 2.2, 5.0, 7.3, SLICE],
  sideUpper: [0, 3.4, 6.2, 8.8, SLICE],
  wingRootUp: [0, 3.4, 7.3, 8.9, SLICE],
  wingRidge: [0, 3.4, 7.3, 8.3, 9.4, SLICE],
  wingLE: [0, 3.4, 7.3, 8.6, 9.7, SLICE],
  wingUnder: [0, 3.4, 7.3, 8.3, 9.4, SLICE],
  wingRootLow: [0, 3.4, 7.3, 8.9, SLICE],
  lowChine: [0, 1.4, 4.2, 7.0, SLICE],
  keelSide: [0, 2.8, 6.0, 8.8, SLICE],
  keel: [0, 4.5, SLICE],
};

export function buildRows(rows: Record<string, number[]>) {
  const b = new Builder();
  const tip = b.add(world(0, [0, 0]));
  // ring order: spine, starboard rows down to keel, port rows back up
  const stb = sectionKeys(9, -1).map((k) => k.name);
  const port = sectionKeys(9, 1).map((k) => k.name).slice(1, -1).reverse();
  const ring = [...stb.map((n) => ({ n, side: -1 as const })), ...port.map((n) => ({ n, side: 1 as const }))];
  const rowIdx = ring.map(({ n, side }) =>
    rows[n].map((s) => {
      if (s === 0) return tip;
      const k = sectionKeys(s, side).find((q) => q.name === n)!;
      return b.add(world(s, k.p));
    }),
  );
  const rowS = ring.map(({ n }) => rows[n]);
  for (let r = 0; r < ring.length; r++) {
    const r2 = (r + 1) % ring.length;
    zip(b, rowIdx[r], rowS[r], rowIdx[r2], rowS[r2]);
  }
  // back cap: fan from the centre of the last ring
  const last = rowIdx.map((row) => row[row.length - 1]);
  let c: V3 = [0, 0, 0];
  for (const i of last) {
    const p = b.p(i);
    c = [c[0] + p[0] / last.length, c[1] + p[1] / last.length, c[2] + p[2] / last.length];
  }
  const ci = b.add(c);
  for (let r = 0; r < last.length; r++) b.tri(ci, last[r], last[(r + 1) % last.length]);
  return orientOutward(b.mesh());
}

/** Triangulate the strip between two rows by walking both station lists in order of distance. */
function zip(b: Builder, A: number[], sa: number[], B: number[], sb: number[]) {
  let i = 0;
  let j = 0;
  while (i < A.length - 1 || j < B.length - 1) {
    const nextA = i < A.length - 1 ? sa[i + 1] : Infinity;
    const nextB = j < B.length - 1 ? sb[j + 1] : Infinity;
    if (nextA <= nextB) {
      b.tri(A[i], A[i + 1], B[j]);
      i++;
    } else {
      b.tri(A[i], B[j + 1], B[j]);
      j++;
    }
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith("route-b.ts")) {
  const [privateDir, ...evidence] = process.argv.slice(2);
  const mesh = buildRows(ROWS_B);
  const st = facetStats(mesh);
  const studio = new Studio();
  const t0 = performance.now();
  const files = await sheets(studio, mesh, "route-b", { privateDir, evidenceDirs: evidence, angle: process.env.P014_ANGLE ?? "-40:40" });
  await studio.close();
  console.log(`route B: ${st.tris} triangles, ${st.creases} edges over 20 deg, ${st.planes} planar groups; values stated: ${Object.values(ROWS_B).reduce((a, r) => a + r.length - 1, 0)} stations; sheets in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const f of files) console.log(f);
}
