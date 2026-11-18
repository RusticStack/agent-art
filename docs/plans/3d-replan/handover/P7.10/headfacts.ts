// P7.10 head measures (development time): triangles per zone, facet size spread, the sharpest
// creases and where, concave dents on the cranium, ear thickness.
// Usage: node headfacts.ts <data folder>...
import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/index.ts";
import { faceLeaves } from "../../../../../src/core3d/human/planes.ts";

const HEAD = /^(scalp|forehead|nose|lips|chin|jaw|(left|right)_(brow|eye|cheek|ear))$/;
for (const dir of process.argv.slice(2))
  for (const sex of ["female", "male"]) {
    const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`, "utf8")).frozen);
    const P = f.positions,
      T = f.triangles,
      nf = T.length / 3;
    const leaf = faceLeaves(f);
    const V = (i: number) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const sub = (a: number[], b: number[]) => a.map((x, k) => x - b[k]);
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
    const N: number[][] = [],
      A: number[] = [],
      C: number[][] = [];
    for (let t = 0; t < nf; t++) {
      const a = V(T[t * 3]),
        b = V(T[t * 3 + 1]),
        c = V(T[t * 3 + 2]);
      const n = cross(sub(b, a), sub(c, a));
      const l = len(n) || 1;
      N.push(n.map((x) => x / l));
      A.push(l / 2);
      C.push([0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3));
    }
    const zone = (t: number) => leaf[t].replace(/^(left|right)_/, "").replace(/_\d$/, "");
    // per zone: count, edge length mean and spread, aspect (longest edge / shortest altitude)
    const by: Record<string, { n: number; e: number[]; asp: number[] }> = {};
    for (let t = 0; t < nf; t++) {
      if (!HEAD.test(leaf[t])) continue;
      const z = zone(t);
      const q = [0, 1, 2].map((k) => V(T[t * 3 + k]));
      const es = [0, 1, 2].map((k) => len(sub(q[(k + 1) % 3], q[k])));
      const s = (by[z] ??= { n: 0, e: [], asp: [] });
      s.n++;
      s.e.push(...es);
      s.asp.push(Math.max(...es) / ((2 * A[t]) / Math.max(...es)));
    }
    const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)];
    console.log(`\n== ${dir.slice(-12)} ${sex}: head ${Object.values(by).reduce((s, x) => s + x.n, 0)} triangles`);
    for (const [z, s] of Object.entries(by))
      console.log(
        `  ${z.padEnd(9)} ${String(s.n).padStart(4)} tris; edge mm p10 ${(pct(s.e, 0.1) * 1000).toFixed(1)} median ${(pct(s.e, 0.5) * 1000).toFixed(1)} p90 ${(pct(s.e, 0.9) * 1000).toFixed(1)} (p90/p10 ${(pct(s.e, 0.9) / pct(s.e, 0.1)).toFixed(1)}); aspect median ${pct(s.asp, 0.5).toFixed(1)} p90 ${pct(s.asp, 0.9).toFixed(1)}`,
      );
    // dihedral angles across head edges; convexity by the outward side
    const ef = new Map<string, number[]>();
    for (let t = 0; t < nf; t++)
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k],
          b = T[t * 3 + ((k + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        (ef.get(key) ?? ef.set(key, []).get(key)!).push(t);
      }
    const creases: { deg: number; concave: boolean; z: string; at: number[] }[] = [];
    for (const [key, fs2] of ef) {
      if (fs2.length !== 2) continue;
      const [t0, t1] = fs2;
      if (!HEAD.test(leaf[t0]) || !HEAD.test(leaf[t1])) continue;
      const d = Math.max(-1, Math.min(1, N[t0][0] * N[t1][0] + N[t0][1] * N[t1][1] + N[t0][2] * N[t1][2]));
      const deg = (Math.acos(d) * 180) / Math.PI;
      // concave when the other face's centre lies in front of this face's plane
      const concave = N[t0][0] * (C[t1][0] - C[t0][0]) + N[t0][1] * (C[t1][1] - C[t0][1]) + N[t0][2] * (C[t1][2] - C[t0][2]) > 1e-7;
      const [a, b] = key.split(",").map(Number);
      creases.push({ deg, concave, z: `${zone(t0)}/${zone(t1)}`, at: sub(V(a), [0, 0, 0]).map((x, k) => (x + V(b)[k]) / 2) });
    }
    creases.sort((x, y) => y.deg - x.deg);
    const crZ: Record<string, number[]> = {};
    for (const c of creases) (crZ[c.z.split("/")[0]] ??= []).push(c.deg);
    console.log(`  facet-to-facet turn (degrees) by zone, median / p90 / max:`);
    for (const [z, a] of Object.entries(crZ)) console.log(`    ${z.padEnd(9)} ${pct(a, 0.5).toFixed(1)} / ${pct(a, 0.9).toFixed(1)} / ${Math.max(...a).toFixed(1)}`);
    console.log(`  sharpest 10 head creases:`);
    for (const c of creases.slice(0, 10)) console.log(`    ${c.deg.toFixed(0)} deg ${c.concave ? "concave" : "convex"} ${c.z} at ${c.at.map((x) => x.toFixed(3)).join(", ")}`);
    // concave edges on the cranium (scalp and forehead): a skull is convex everywhere there
    const cran = creases.filter((c) => /^(scalp|forehead)\/(scalp|forehead)$/.test(c.z));
    const dents = cran.filter((c) => c.concave && c.deg > 2);
    console.log(`  cranium: ${cran.length} edges, ${dents.length} concave by more than 2 degrees (${dents.filter((c) => c.deg > 8).length} by more than 8); worst: ${dents.slice(0, 5).map((c) => `${c.deg.toFixed(0)} deg at ${c.at.map((x) => x.toFixed(3)).join(",")}`).join("; ")}`);
    // ear thickness: for each ear vertex, distance through the ear along its normal to the far side
    const earV = new Set<number>();
    for (let t = 0; t < nf; t++) if (leaf[t] === "left_ear") for (let k = 0; k < 3; k++) earV.add(T[t * 3 + k]);
    const earF = [...Array(nf).keys()].filter((t) => leaf[t] === "left_ear");
    const VN = new Map<number, number[]>();
    for (const t of earF) for (let k = 0; k < 3; k++) { const v = T[t * 3 + k]; const n = VN.get(v) ?? [0, 0, 0]; VN.set(v, n.map((x, j) => x + N[t][j] * A[t])); }
    const thick: number[] = [];
    for (const v of earV) {
      const n0 = VN.get(v)!; const l = len(n0) || 1; const n = n0.map((x) => -x / l);
      const o = V(v);
      let best = Infinity;
      for (let t = 0; t < nf; t++) {
        if (!HEAD.test(leaf[t])) continue;
        if ([0, 1, 2].some((k) => T[t * 3 + k] === v)) continue;
        // ray o + s n against triangle t
        const a = V(T[t * 3]), b = V(T[t * 3 + 1]), c = V(T[t * 3 + 2]);
        const e1 = sub(b, a), e2 = sub(c, a), p = cross(n, e2);
        const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
        if (Math.abs(det) < 1e-12) continue;
        const tv = sub(o, a);
        const u = (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2]) / det;
        if (u < 0 || u > 1) continue;
        const qv = cross(tv, e1);
        const w = (n[0] * qv[0] + n[1] * qv[1] + n[2] * qv[2]) / det;
        if (w < 0 || u + w > 1) continue;
        const s = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det;
        if (s > 1e-5 && s < best) best = s;
      }
      if (best < 0.05) thick.push(best);
    }
    const ear = landmarkAt(f, "left_ear_top");
    console.log(`  left ear: ${earF.length} triangles, ${earV.size} corners, ear top at ${ear.map((x) => x.toFixed(3)).join(",")}; thickness through the ear (mm) p10 ${(pct(thick, 0.1) * 1000).toFixed(1)} median ${(pct(thick, 0.5) * 1000).toFixed(1)} p90 ${(pct(thick, 0.9) * 1000).toFixed(1)} over ${thick.length} corners`);
  }
