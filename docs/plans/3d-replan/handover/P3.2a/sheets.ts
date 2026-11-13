// Sheets for P3.2a: each test body at three sizes (columns) and two unevenness values (rows),
// laid side by side in one mesh, rendered by the studio sheet command with a key light.
//   node docs/plans/3d-replan/handover/P3.2a/sheets.ts <out dir> [body ...]
// Bodies: box hull blob tube hand plate head0 hand0 (head0 / hand0: the P0.15 dense meshes,
// read from P015_DIR if it holds them).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as B from "../../../../../test/3d/kernel/mesh-seeded-bodies.ts";
import {
  seededFacet,
  makeMesh,
  checkMesh,
} from "../../../../../src/core3d/kernel/mesh/index.ts";
import type {
  RegionMesh,
  SeededOptions,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/index.ts";

const out = process.argv[2] ?? "evidence/P3.2a";
const want = process.argv.slice(3);
const P015 = process.env.P015_DIR ?? "C:/dev-overflow/claude-tmp/P0.15";
fs.mkdirSync(out, { recursive: true });

/** An .obj read as one closed mesh: each open loop capped by a fan round its middle. */
function closedObj(file: string, name: string): RegionMesh {
  const P: number[] = [];
  const T: number[] = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "v") P.push(+p[1], +p[2], +p[3]);
    else if (p[0] === "f") {
      const ids = p.slice(1).map((x) => parseInt(x, 10) - 1);
      for (let i = 1; i + 1 < ids.length; i++)
        T.push(ids[0], ids[i], ids[i + 1]);
    }
  }
  const half = new Set<string>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) half.add(`${T[t + k]},${T[t + ((k + 1) % 3)]}`);
  const next = new Map<number, number>();
  for (const e of half) {
    const [a, b] = e.split(",").map(Number);
    if (!half.has(`${b},${a}`)) next.set(b, a);
  }
  const seen = new Set<number>();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop: number[] = [];
    let v = s;
    while (!seen.has(v) && next.has(v)) {
      seen.add(v);
      loop.push(v);
      v = next.get(v) as number;
    }
    const c = [0, 0, 0];
    for (const x of loop)
      for (let a = 0; a < 3; a++) c[a] += P[x * 3 + a] / loop.length;
    const apex = P.length / 3;
    P.push(c[0], c[1], c[2]);
    for (let i = 0; i < loop.length; i++)
      T.push(loop[i], loop[(i + 1) % loop.length], apex);
  }
  return makeMesh({ positions: P, triangles: T, regionNames: [name] });
}

function handAxesFromJoints(): { name: string; points: Vec3[] }[] {
  const j = JSON.parse(
    fs.readFileSync(path.join(P015, "hand-joints.json"), "utf8"),
  ) as Record<string, Vec3>;
  const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const out: { name: string; points: Vec3[] }[] = [];
  for (let f = 1; f <= 5; f++) {
    const g = (s: number, e: string) => j[`finger${f}-${s}.L ${e}`];
    if (!g(1, "head")) continue;
    out.push({
      name: `finger${f}`,
      points: [
        lerp(g(1, "head"), g(1, "tail"), f === 1 ? 0.55 : 0.4),
        g(1, "tail"),
        g(2, "tail"),
        lerp(g(3, "head"), g(3, "tail"), 0.6),
      ],
    });
  }
  return out;
}

const bodies: Record<
  string,
  () => {
    m: RegionMesh;
    sizes: number[];
    extra?: Partial<SeededOptions>;
  } | null
> = {
  box: () => ({ m: B.chamferBox(0.5, 0.08, 0.03), sizes: [0.4, 0.2, 0.1] }),
  hull: () => ({
    m: B.hullBody(0.05),
    sizes: [0.9, 0.5, 0.3],
    extra: { symmetry: true },
  }),
  blob: () => ({ m: B.blob(0.045), sizes: [0.4, 0.25, 0.12] }),
  tube: () => ({
    m: B.bentTube(),
    sizes: [0.2, 0.12, 0.07],
    extra: { axes: [{ points: B.bentAxis() }] },
  }),
  hand: () => ({
    m: B.handBody(),
    sizes: [0.03, 0.018, 0.011],
    extra: { axes: B.handAxes() },
  }),
  plate: () => ({ m: B.thinPlate(), sizes: [0.4, 0.2, 0.1] }),
  head0: () => {
    const f = path.join(P015, "extract", "mh-female-head.obj");
    return fs.existsSync(f)
      ? { m: closedObj(f, "head:skin"), sizes: [0.05, 0.03, 0.018] }
      : null;
  },
  hand0: () => {
    const f = path.join(P015, "extract", "mh-female-hand-left.obj");
    if (!fs.existsSync(f)) return null;
    return {
      m: closedObj(f, "hand:skin"),
      sizes: [0.03, 0.018, 0.011],
      extra: { axes: handAxesFromJoints() },
    };
  },
};

const UNEVEN = [0.2, 0.8];
const rows: string[] = [];
for (const name of want.length ? want : Object.keys(bodies)) {
  const b = bodies[name]();
  if (!b) {
    rows.push(`${name}: mesh file not found, skipped`);
    continue;
  }
  const inCheck = checkMesh(b.m, { skipSelfIntersection: true });
  if (!inCheck.ok) {
    rows.push(`${name}: input not closed (${inCheck.message}), skipped`);
    continue;
  }
  const P = b.m.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < P.length / 3; v++)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], P[v * 3 + a]);
      hi[a] = Math.max(hi[a], P[v * 3 + a]);
    }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 1.25;
  const pos: number[] = [];
  const idx: number[] = [];
  const col: number[] = [];
  const L = [0.45, 0.7, 0.55].map((x) => x / Math.hypot(0.45, 0.7, 0.55));
  b.sizes.forEach((size, i) =>
    UNEVEN.forEach((uneven, j) => {
      let res;
      try {
        res = seededFacet(b.m, { size, uneven, seed: 3, ...b.extra });
      } catch (e) {
        rows.push(
          `${name} size ${size} uneven ${uneven}: REFUSED ${(e as Error).message}`,
        );
        return;
      }
      const r = res.report;
      rows.push(
        `${name} | ${size} | ${uneven} | ${r.facets} | ${r.triangles} | ${r.smallestAngle.toFixed(1)} | ${(r.deviation.max * 1000).toFixed(1)} | ${(r.deviation.mean * 1000).toFixed(2)} | ${r.volumeRatio.toFixed(3)} | ${r.facetArea.smallest.toExponential(2)} / ${r.facetArea.median.toExponential(2)} / ${r.facetArea.largest.toExponential(2)} | ${r.ms.toFixed(0)} | ${res.mesh.check?.ok ? "valid" : res.mesh.check?.message}`,
      );
      const m = res.mesh;
      const base = pos.length / 3;
      const off = [i * span - lo[0], -j * span - lo[1], -lo[2]];
      for (let v = 0; v < m.positions.length / 3; v++)
        for (let a = 0; a < 3; a++) pos.push(m.positions[v * 3 + a] + off[a]);
      for (let t = 0; t < m.triangles.length / 3; t++) {
        const [x, y, z] = [0, 1, 2].map((k) => m.triangles[t * 3 + k]);
        idx.push(base + x, base + y, base + z);
        const p = (q: number) => [0, 1, 2].map((a) => m.positions[q * 3 + a]);
        const A = p(x);
        const Bp = p(y);
        const C = p(z);
        const u = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]];
        const w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        const n = [
          u[1] * w[2] - u[2] * w[1],
          u[2] * w[0] - u[0] * w[2],
          u[0] * w[1] - u[1] * w[0],
        ];
        const nl = Math.hypot(...n) || 1;
        const lit = Math.max(0, (n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / nl);
        const hue = (m.region[t] * 0.61803398875) % 1;
        const tint = [
          0.78 + 0.1 * Math.cos(6.283 * hue),
          0.76 + 0.1 * Math.cos(6.283 * (hue - 0.33)),
          0.74 + 0.1 * Math.cos(6.283 * (hue - 0.66)),
        ];
        const g = 0.18 + 0.82 * lit;
        col.push(tint[0] * g, tint[1] * g, tint[2] * g);
      }
    }),
  );
  const jf = path.join(out, `${name}.json`);
  fs.writeFileSync(
    jf,
    JSON.stringify({ positions: pos, indices: idx, faceColors: col }),
  );
  const png = path.join(out, `sheet-${name}.png`);
  try {
    execFileSync(
      process.execPath,
      [
        "src/core3d/look/cli.ts",
        jf,
        png,
        "--views",
        "0:20,40:25,200:25",
        "--colors",
        "--tile",
        "900",
        "--columns",
        "1",
        "--edges",
        "none",
      ],
      { stdio: "pipe", timeout: 300000 },
    );
    rows.push(`${name}: sheet ${png}`);
  } catch (e) {
    rows.push(`${name}: sheet failed ${(e as Error).message.slice(0, 300)}`);
  }
}
console.log(
  "body | size m | uneven | facets | triangles | smallest angle deg | max dev mm | mean dev mm | volume ratio | facet area smallest/median/largest m2 | ms | check",
);
for (const r of rows) console.log(r);
