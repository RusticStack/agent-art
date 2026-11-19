// The CPU renderer's raster rate (native/render id pass), by the protocol of the OPT18 research
// note Q2.5: covered samples (1 sample per pixel), p50 and p95 of 5 runs, one thread for the
// per-core figure, CPU and rustc recorded. Workloads: FillrateTest-style random right triangles
// (legs of `size` px), and one real sheet (8 orthographic 700 px views of a corpus mesh).
// Tiles of 32 and 64 px; threads 1, 4 and 24.
// Use: node scripts/perf/raster-bench.mjs [--json out.json]   (needs node scripts/build-native.mjs)
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const { loadKernels } = await import('../../src/core3d/backends/kernels.ts');
const k = loadKernels('native');
if (typeof k === 'string' || !k.raster) throw new Error(`raster-bench: no native renderer (${typeof k === 'string' ? k : 'file without renderer'})`);
const R = k.raster;
const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const RUNS = 5;

const rnd = (seed) => {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
};
const I16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** n right triangles with legs of `size` px, in a w x h picture, ids 1..n. */
function fillrate(n, size, w, h) {
  const r = rnd(size * 7919 + n);
  const pos = new Float64Array(n * 9);
  for (let t = 0; t < n; t++) {
    const x = r() * (w - size), y = r() * (h - size), z = r() * 1.8 - 0.9;
    const P = [[x, y], [x + size, y], [x, y + size]];
    P.forEach(([px, py], j) => pos.set([(px / w) * 2 - 1, 1 - (py / h) * 2, z], t * 9 + j * 3));
  }
  const tri = Uint32Array.from({ length: n * 3 }, (_, i) => i);
  const ids = Uint32Array.from({ length: n }, (_, i) => i + 1);
  return { pos, tri, ids, mats: Float64Array.from(I16), draws: Uint32Array.from([0, n]), viewProj: Float64Array.from(I16), cull: 0 };
}

/** Orthographic view-projection of the views az/el (degrees) fitting the mesh's bounding sphere. */
function orthoViews(P) {
  let c = [0, 0, 0];
  const nv = P.length / 3;
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) c[a] += P[i * 3 + a] / nv;
  let rad = 0;
  for (let i = 0; i < nv; i++) rad = Math.max(rad, Math.hypot(P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]));
  const views = [[45, 20], [-45, 20], [135, 20], [-135, 20], [0, 0], [90, 0], [0, 90], [30, -15]];
  return views.map(([az, el]) => {
    const A = (az * Math.PI) / 180, E = (el * Math.PI) / 180;
    // rows of the view rotation: right, up, back
    const back = [Math.sin(A) * Math.cos(E), Math.sin(E), Math.cos(A) * Math.cos(E)];
    let right = [Math.cos(A), 0, -Math.sin(A)];
    if (Math.abs(el) === 90) right = [1, 0, 0];
    const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
    const s = 1 / rad;
    const m = new Array(16).fill(0);
    for (let j = 0; j < 3; j++) {
      m[j * 4] = right[j] * s;
      m[j * 4 + 1] = up[j] * s;
      m[j * 4 + 2] = -back[j] * s * 0.5;
    }
    m[12] = -(right[0] * c[0] + right[1] * c[1] + right[2] * c[2]) * s;
    m[13] = -(up[0] * c[0] + up[1] * c[1] + up[2] * c[2]) * s;
    m[14] = (back[0] * c[0] + back[1] * c[1] + back[2] * c[2]) * s * 0.5;
    m[15] = 1;
    return Float64Array.from(m);
  });
}

const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * (a.length - 1) + 0.5))];

function time(fn) {
  const ms = [];
  let covered = 0;
  fn(); // warm
  for (let i = 0; i < RUNS; i++) {
    const t0 = process.hrtime.bigint();
    covered = fn();
    ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return { p50: pct(ms, 0.5), p95: pct(ms, 0.95), covered };
}

const rows = [];
const W = 1024, H = 1024;
for (const [n, size] of [[20000, 8], [4000, 32], [400, 128]]) {
  const s = fillrate(n, size, W, H);
  for (const tile of [32, 64])
    for (const threads of [1, 4, 24]) {
      const r = time(() => R.ids(s, W, H, { tile, threads }).covered);
      rows.push({ workload: `fillrate ${n} x ${size} px`, tile, threads, ...r, msps: r.covered / r.p50 / 1e3 });
    }
}

async function sheetRows(name, P, T) {
  const vps = orthoViews(P);
  const s = { pos: Float64Array.from(P), tri: Uint32Array.from(T), ids: Uint32Array.from({ length: T.length / 3 }, (_, i) => (i % 65535) + 1), mats: Float64Array.from(I16), draws: Uint32Array.from([0, T.length / 3]), cull: 0 };
  for (const tile of [32, 64])
    for (const threads of [1, 4, 24]) {
      const r = time(() => {
        let c = 0;
        for (const viewProj of vps) c += R.ids({ ...s, viewProj }, 700, 700, { tile, threads }).covered;
        return c;
      });
      rows.push({ workload: `sheet ${name} (${T.length / 3} tri, 8 x 700 px)`, tile, threads, ...r, msps: r.covered / r.p50 / 1e3 });
    }
}
const { carbine } = await import('../../docs/plans/3d-replan/handover/H9/weapons.ts');
const g = carbine();
await sheetRows('weapon', g.body.positions, g.body.triangles);
const { loadBase } = await import('../../src/core3d/human/base.ts');
const f = loadBase('female');
await sheetRows('female body', f.positions, f.triangles);

let rustc = '';
try {
  rustc = execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim();
} catch {}
const cpu = os.cpus()[0];
console.log(`cpu: ${cpu.model} (${os.cpus().length} logical), ${os.platform()} ${os.release()}; ${rustc}; target features: x86-64 baseline (no target-cpu flag); 1 sample per pixel`);
console.log('| workload | tile | threads | p50 ms | p95 ms | covered samples | M samples/s (p50) |');
console.log('|---|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.workload} | ${r.tile} | ${r.threads} | ${r.p50.toFixed(2)} | ${r.p95.toFixed(2)} | ${r.covered} | ${r.msps.toFixed(1)} |`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ cpu: cpu.model, rustc, rows }, null, 1));
