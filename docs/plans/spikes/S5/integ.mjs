// S5 integration facts: wasm size, init, worker thread, delete()/leak, threads, float32 precision at px coordinates.
// node integ.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { CASES } from './cases.mjs';
import { initManifold, toManifoldMeshes, FX, volume, triCount } from './lib.mjs';
import { robustBoolean } from '../../../../src/meshbool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const R = { };
const pkgDir = path.dirname(fileURLToPath(import.meta.resolve('manifold-3d')));
R.files = Object.fromEntries(['manifold.wasm', 'manifold.js', 'manifold.d.ts', 'LICENSE'].map((f) => [f, fs.statSync(path.join(pkgDir, f)).size]));
R.version = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version;

// init time, 5 fresh child imports measured in-process once (import + instantiate)
const W = await initManifold();
R.initMs = { import: +W.initMs.import.toFixed(1), instantiate: +W.initMs.instantiate.toFixed(1) };
const { Manifold } = W;

// ---- worker thread
{
  const code = `
    import { parentPort } from 'node:worker_threads';
    const t0 = performance.now();
    const { default: Module } = await import('manifold-3d');
    const w = await Module(); w.setup();
    const t1 = performance.now();
    const a = w.Manifold.sphere(50, 64), b = w.Manifold.cube([80, 80, 80], true).translate([30, 0, 0]);
    const r = a.subtract(b); const n = r.numTri(); const v = r.volume();
    parentPort.postMessage({ initMs: t1 - t0, tris: n, volume: v, opMs: performance.now() - t1 });
  `;
  const file = path.join(here, '_worker.mjs');
  fs.writeFileSync(file, code);
  R.worker = await new Promise((res, rej) => { const w = new Worker(file); w.on('message', (m) => { res(m); w.terminate(); }); w.on('error', rej); });
  fs.rmSync(file);
}

// ---- delete() / leak: 400 sphere booleans, with and without delete
{
  const run = (del) => {
    const rss0 = process.memoryUsage().rss;
    for (let i = 0; i < 400; i++) {
      const a = Manifold.sphere(50, 96), b = Manifold.sphere(40, 96).translate([20, 0, 0]);
      const r = a.subtract(b); r.getMesh();
      if (del) { r.delete(); a.delete(); b.delete(); }
    }
    return Math.round((process.memoryUsage().rss - rss0) / 1048576);
  };
  const withDelete = run(true);
  if (globalThis.gc) globalThis.gc();
  const without = run(false);
  R.leak = { rssGrowthMB_400ops_withDelete: withDelete, rssGrowthMB_400ops_withoutDelete: without, note: 'each op: 2 spheres r50/r40 96 segments, subtract, getMesh' };
}

// ---- threads: cpu time / wall time during a large boolean
{
  const { A, B } = CASES['sphere-sphere-100k']();
  const conv = toManifoldMeshes([A, B], { props: true, faceIds: true });
  const mans = conv.meshes.map((m) => Manifold.ofMesh(m));
  const c0 = process.cpuUsage(), t0 = performance.now();
  const r = mans[0].add(mans[1]); r.numTri();
  const wall = performance.now() - t0, cpu = process.cpuUsage(c0);
  R.threads = { inputTris: triCount(A) + triCount(B), wallMs: Math.round(wall), cpuUserMs: Math.round(cpu.user / 1000), cpuSysMs: Math.round(cpu.system / 1000), ratio: +((cpu.user + cpu.system) / 1000 / wall).toFixed(2), hasInitTBB: typeof W.initTBB };
}

// ---- float32 precision at px coordinates: A = [X, X+100] x [0,100] x [0,100]; B = A shifted +d in x; union volume should be 1e4 * (100 + d)
{
  const rows = [];
  for (const X of [0, 1900]) {
    for (const d of [1e-2, 1e-3, 1e-4, 5e-5, 1e-5]) {
      const A = FX.boxMesh([X, 0, 0], [X + 100, 100, 100], { color: '#8a8a94' }), B = FX.boxMesh([X + d, 0, 0], [X + 100 + d, 100, 100], { color: '#c9a14a' });
      const expect = 1e4 * (100 + d);
      const rob = robustBoolean('union', A, B).mesh;
      const conv = toManifoldMeshes([A, B], { props: false, faceIds: false });
      const mans = conv.meshes.map((m) => Manifold.ofMesh(m));
      const U = mans[0].add(mans[1]);
      rows.push({ x0: X, shift: d, expectedVolume: expect, robust: { tris: triCount(rob), volErr: +(volume(rob) - expect).toExponential(2) }, manifold: { tris: U.numTri(), volErr: +(U.volume() - expect).toExponential(2), tolerance: +U.tolerance().toExponential(2), inputTolerance: +mans[0].tolerance().toExponential(2) } });
      U.delete(); mans.forEach((m) => m.delete());
    }
  }
  R.precision = rows;
}
console.log(JSON.stringify(R, null, 1));
