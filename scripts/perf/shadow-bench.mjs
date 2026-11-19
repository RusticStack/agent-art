// Shadow-ray cost (package B1 of the OPT18 plan): builds the occlusion bake's tree (surface/bvh.ts)
// for a mesh, writes it with the mesh to a binary file, and runs the bench in native/bench, which
// casts any-hit rays through native/kernels/src/occl.rs (unchanged) from the pixels of a 1024 px
// view: shadow-length rays to a disk light and occlusion-length rays over the hemisphere, at
// S = 4, 16, 64 and 1, 4, 24 threads, five runs each.
//
// Use: node scripts/perf/shadow-bench.mjs <mesh> [--out results.json]
//   <mesh>: "gen300k" (generated here: 235 overlapping icospheres, 300,800 triangles), or a JSON
//   file with { positions, triangles } (the 212k weapon state lives outside the repository).
// The bench binary must be built first:
//   cargo build --release --manifest-path native/bench/Cargo.toml   (CARGO_TARGET_DIR respected)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Bvh } from '../../src/core3d/surface/bvh.ts';

/** Icosphere of `sub` subdivisions (20 * 4^sub triangles), unit radius. */
function icosphere(sub) {
  const t = (1 + Math.sqrt(5)) / 2;
  let P = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const unit = (p) => { const l = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]); return [p[0] / l, p[1] / l, p[2] / l]; };
  P = P.map(unit);
  for (let s = 0; s < sub; s++) {
    const mid = new Map();
    const m = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mid.has(k)) { P.push(unit([(P[a][0] + P[b][0]) / 2, (P[a][1] + P[b][1]) / 2, (P[a][2] + P[b][2]) / 2])); mid.set(k, P.length - 1); }
      return mid.get(k);
    };
    F = F.flatMap(([a, b, c]) => { const ab = m(a, b), bc = m(b, c), ca = m(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
  }
  return { P, F };
}

/** 235 icospheres (1280 triangles each) of radius 0.04 to 0.16 m, seeded, overlapping in a 1 m cube. */
function gen300k() {
  const { P, F } = icosphere(3);
  let s = 12345;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296);
  const pos = [], tri = [];
  for (let k = 0; k < 235; k++) {
    const c = [r() - 0.5, r() - 0.5, r() - 0.5], rad = 0.04 + 0.12 * r();
    const base = pos.length / 3;
    for (const p of P) pos.push(c[0] + rad * p[0], c[1] + rad * p[1], c[2] + rad * p[2]);
    for (const f of F) tri.push(base + f[0], base + f[1], base + f[2]);
  }
  return { positions: Float64Array.from(pos), triangles: Uint32Array.from(tri) };
}

const a = process.argv.slice(2);
const oi = a.indexOf('--out');
const outJson = oi >= 0 ? a.splice(oi, 2)[1] : null;
const src = a[0];
if (!src) { console.error('usage: node scripts/perf/shadow-bench.mjs <gen300k | mesh.json> [--out results.json]'); process.exit(2); }
let mesh;
if (src === 'gen300k') mesh = gen300k();
else { const j = JSON.parse(fs.readFileSync(src, 'utf8')); mesh = { positions: Float64Array.from(j.positions), triangles: Uint32Array.from(j.triangles) }; }

const t0 = performance.now();
const d = new Bvh(mesh.positions, mesh.triangles).data();
const buildMs = Math.round(performance.now() - t0);
const nv = mesh.positions.length / 3, nt = mesh.triangles.length / 3, items = d.tv.length / 9;
const head = new Uint32Array([nv, nt, d.nodes, items]);
const parts = [head, mesh.positions, mesh.triangles, d.box.subarray(0, d.nodes * 6), d.node.subarray(0, d.nodes * 4), d.tv];
const file = path.join(os.tmpdir(), `agent-art-shadow-${process.pid}.bin`);
fs.writeFileSync(file, Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))));
const treeMb = Math.round(((d.nodes * 6 * 8 + d.nodes * 4 * 4 + d.tv.length * 8) / 1048576) * 10) / 10;
console.error(`[shadow-bench] ${src}: ${nt} triangles, ${d.nodes} nodes, tree ${treeMb} MB, built in ${buildMs} ms (TypeScript)`);

const target = process.env.CARGO_TARGET_DIR || path.join('native', 'bench', 'target');
const exe = path.join(target, 'release', process.platform === 'win32' ? 'shadow-bench.exe' : 'shadow-bench');
const r = spawnSync(exe, [file], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 26 });
fs.rmSync(file, { force: true });
if (r.status !== 0) { console.error(`[shadow-bench] bench failed (${r.error?.message ?? r.status}); build it first`); process.exit(1); }
const res = { mesh: src === 'gen300k' ? 'gen300k' : path.basename(src), triangles: nt, nodes: d.nodes, tree_mb: treeMb, cpu: os.cpus()[0]?.model, logical_cpus: os.cpus().length, ...JSON.parse(r.stdout) };
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
const f = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);
console.log(`${res.mesh}: ${nt} triangles; view ${res.width} x ${res.height}, covered ${res.covered}, lit ${res.lit}`);
console.log('| rays | S | threads | rays cast | p50 ms | p95 ms | Mrays/s (p50) | ms per covered MP (p50) |');
console.log('|---|---|---|---|---|---|---|---|');
for (const x of res.rows) console.log(`| ${x.kind} | ${x.s} | ${x.threads} | ${x.rays} | ${f(x.p50_ms)} | ${f(x.p95_ms)} | ${f(x.mrays_s)} | ${f(x.ms_per_mp)} |`);
