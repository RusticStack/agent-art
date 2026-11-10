// Builds the S7 test assets into OUT (default C:/dev-overflow/claude-tmp/s7/assets):
//   gunship.glb   the gunship template, static landed, profile three (real repo export path)
//   pbr.glb       materials v2 demo hull (clearcoat PBR + normal map, 32 px pixel-art textures)
//   heavy_2k.glb  ~510k triangle displaced sphere, three smooth 2048 textures (base, normal, ORM)
//   heavy_4k.glb  the same mesh with 4096 textures
//   heavy_1m.glb  1.02M triangles (1024 x 500 sphere), 256 px textures: geometry-only scale test
// Usage: node make-assets.mjs [out dir] [which...]   (which: gunship pbr heavy_2k heavy_4k)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const src = (f) => pathToFileURL(path.join(repo, 'src', f)).href;
const { Engine } = await import(src('engine.js'));
const { writeGLB } = await import(src('glb.js'));
const { makeSet } = await import('./texgen.mjs');

const OUT = path.resolve(process.argv[2] || 'C:/dev-overflow/claude-tmp/s7/assets');
const which = new Set(process.argv.slice(3).length ? process.argv.slice(3) : ['gunship', 'pbr', 'heavy_2k', 'heavy_4k']);
fs.mkdirSync(OUT, { recursive: true });
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-s7-'));
process.env.AGENT_ART_HOME = home;
const e = new Engine({ home });
const run = (op, a) => e.run(op, a, 'agent');
const ms = (t) => Math.round(performance.now() - t);
const log = {};

if (which.has('gunship')) {
  const t = performance.now();
  run('model_create', { name: 'tern', template: 'gunship', seed: 4 });
  const r = run('model_export', { name: 'tern', path: path.join(OUT, 'gunship.glb'), profile: 'three', static: 'landed' });
  log.gunship = { bytes: r.bytes, triangles: r.triangles, materials: r.materials, textures: r.textures, ms: ms(t) };
}

if (which.has('pbr')) {
  const t = performance.now();
  const draw = (canvas, commands, layer) => e.run('draw', { canvas, commands, ...(layer ? { layer } : {}) });
  e.run('create', { name: 'hull', width: 32 });
  draw('hull', [
    { op: 'noise', colors: ['#56627a', '#5c6880', '#606c84'], scale: 4, seed: 3 },
    { op: 'line', x1: 0, y1: 0, x2: 31, y2: 0, color: '#262b35' }, { op: 'line', x1: 0, y1: 0, x2: 0, y2: 31, color: '#262b35' },
    { op: 'line', x1: 16, y1: 1, x2: 16, y2: 15, color: '#2c323c' }, { op: 'line', x1: 1, y1: 16, x2: 31, y2: 16, color: '#2c323c' },
    { op: 'rect', x: 20, y: 20, w: 8, h: 3, color: '#c89a2a' },
  ]);
  for (const l of ['height', 'metal', 'rough', 'ao']) e.run('layer', { canvas: 'hull', action: 'add', name: l });
  draw('hull', [
    { op: 'rect', x: 0, y: 0, w: 32, h: 32, color: '#c0c0c0' }, { op: 'line', x1: 16, y1: 1, x2: 16, y2: 15, color: '#303030' }, { op: 'line', x1: 1, y1: 16, x2: 31, y2: 16, color: '#303030' },
    { op: 'rect', x: 4, y: 20, w: 9, h: 8, color: '#707070' },
  ], 'height');
  draw('hull', [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: '#383838' }], 'metal');
  draw('hull', [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: '#8a8a8a' }, { op: 'rect', x: 20, y: 20, w: 8, h: 3, color: '#d0d0d0' }], 'rough');
  draw('hull', [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: '#ffffff' }, { op: 'line', x1: 1, y1: 17, x2: 31, y2: 17, color: '#909090' }], 'ao');
  e.run('model_create', { name: 'demo_hull', overwrite: true, parts: [
    { type: 'box', w: 64, h: 6, d: 64, bevel: 2, texture: 'hull', material: 'painted_hull' },
    { type: 'box', w: 64, h: 6, d: 64, bevel: 2, texture: 'hull', material: 'painted_metal', at: [70, 0, 0] },
  ] });
  const r = run('model_export', { name: 'demo_hull', path: path.join(OUT, 'pbr.glb'), profile: 'three' });
  log.pbr = { bytes: r.bytes, triangles: r.triangles, extensions: r.materials_v2?.extensions, ms: ms(t) };
}

// ----- heavy synthetic: a displaced UV sphere, one mesh, one material, three smooth textures -----
function sphere(U, V) {
  const nv = (U + 1) * (V + 1);
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const waves = [[3, 0.07], [7, 0.03], [19, 0.012], [43, 0.005], [97, 0.0025]].map(([f, a], i) => ({ f, a, p: [i * 1.7, i * 2.3, i * 0.9] }));
  const radius = (x, y, z) => {
    let r = 1;
    for (const w of waves) r += w.a * Math.sin(w.f * x + w.p[0]) * Math.sin(w.f * y + w.p[1]) * Math.sin(w.f * z + w.p[2]);
    return r;
  };
  for (let j = 0; j <= V; j++) {
    const th = (j / V) * Math.PI;
    for (let i = 0; i <= U; i++) {
      const ph = (i / U) * Math.PI * 2, k = j * (U + 1) + i;
      const dx = Math.sin(th) * Math.cos(ph), dy = Math.cos(th), dz = Math.sin(th) * Math.sin(ph);
      const r = radius(dx, dy, dz);
      pos.set([dx * r, dy * r, dz * r], k * 3);
      uv.set([i / U, j / V], k * 2);
    }
  }
  const idx = new Uint32Array(U * V * 6);
  let n = 0;
  for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
    const a = j * (U + 1) + i, b = a + 1, c = a + U + 1, d = c + 1;
    if (j > 0) { idx[n++] = a; idx[n++] = c; idx[n++] = b; }
    if (j < V - 1) { idx[n++] = b; idx[n++] = c; idx[n++] = d; }
  }
  const index = idx.subarray(0, n);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const q of [a, b, c]) { nrm[q] += nx; nrm[q + 1] += ny; nrm[q + 2] += nz; }
  }
  // seam vertices (i = 0 and i = U) share a position: average their normals so shading is continuous
  for (let j = 0; j <= V; j++) {
    const a = (j * (U + 1)) * 3, b = (j * (U + 1) + U) * 3;
    for (let k = 0; k < 3; k++) { const s = nrm[a + k] + nrm[b + k]; nrm[a + k] = nrm[b + k] = s; }
  }
  for (let i = 0; i < nrm.length; i += 3) { const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1; nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l; }
  return { pos, nrm, uv, idx: Uint32Array.from(index) };
}

for (const [label, n] of [['heavy_2k', 2048], ['heavy_4k', 4096], ['heavy_1m', 256]]) {
  if (!which.has(label)) continue;
  let t = performance.now();
  const set = makeSet(n, 7);
  const tTex = ms(t);
  t = performance.now();
  const g = label === 'heavy_1m' ? sphere(1024, 500) : sphere(512, 500);
  const tex = { key: label, name: label, width: n, height: n, data: set.base, normal: set.normal, mr: set.orm };
  const { glb, stats } = writeGLB({ meshes: [{ name: 'rock', groups: [{ ...g, tex }] }], nodes: [{ name: 'rock', mesh: 0 }] }, { scale: 1, name: label });
  fs.writeFileSync(path.join(OUT, `${label}.glb`), glb);
  // the raw RGBA sources too, so the texture measurements can compare against the exact input
  for (const k of ['base', 'normal', 'orm']) fs.writeFileSync(path.join(OUT, `${label}_${k}.rgba`), set[k]);
  log[label] = { bytes: glb.length, triangles: stats.triangles, vertices: stats.vertices, textures: stats.textures, tex_ms: tTex, mesh_and_write_ms: ms(t) };
}
console.log(JSON.stringify(log, null, 1));
fs.writeFileSync(path.join(OUT, 'assets.json'), JSON.stringify(log, null, 1));
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }));
