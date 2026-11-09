// fp3: physical 3D viewmodel rendered to pixel art (plan-fp.md). Steps 1-2: camera, near clipping,
// G-buffer, cards, stylisation, palette.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRig } from '../src/fpsweep.js';
import { gunModel } from '../src/fpkit.js';
import { cam3, proj3, unproj3, rasterG, mergeG, rasterCard, drawableOfNodes, m34, clipNear } from '../src/fp3raster.js';
import { stylize, mat3, MATS, hex3, INK, mergePalette, paletteOf, autoTexel, Tband, cleanup } from '../src/fp3style.js';
import { placeHip, hipRotation, PLACE3 } from '../src/fp3anim.js';
import { parseColor } from '../src/color.js';

const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const rig = (parts, name = 't') => buildRig(null, { name, parts, scale: 100, grid: 1, origin: 'auto' });
/** Box part by centre and size (cm). */
const box = (c, s, mat, o = {}) => ({ type: 'box', w: s[0], h: s[1], d: s[2], at: [c[0], c[1] - s[1] / 2, c[2]], texture: hex3(mat), ...o });
const dr = (r, R = I, P = [0, 0, 0], o) => drawableOfNodes(r.info, m34(R, P), undefined, o);
const count = (G) => { let n = 0; for (let p = 0; p < G.W * G.H; p++) if (G.mat[p] >= 0) n++; return n; };

test('fp3 raster: a cube projects to the analytic rectangle with the analytic depth', () => {
  const cam = cam3(192, 108, 50);
  const G = rasterG(dr(rig([box([0, 0, -30], [4, 4, 4], 'steel_bare')])), cam, { ss: 1 });
  // front face at z = -28: half size 2 cm -> f * 2 / 28 px
  const hw = (cam.f * 2) / 28;
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, dc = 0;
  for (let p = 0; p < G.W * G.H; p++) if (G.mat[p] >= 0) { const x = p % G.W, y = (p / G.W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  assert.ok(Math.abs(x1 - x0 + 1 - 2 * hw) <= 1.5 && Math.abs(y1 - y0 + 1 - 2 * hw) <= 1.5, `${x1 - x0 + 1} vs ${2 * hw}`);
  dc = G.depth[54 * 192 + 96];
  assert.ok(Math.abs(dc - 28) <= 0.05, `centre depth ${dc}`);
  const p = proj3(cam, [1, 2, -10]), u = unproj3(cam, p[0], p[1], p[2]);
  assert.ok(Math.hypot(u[0] - 1, u[1] - 2, u[2] + 10) < 1e-9);
});

test('fp3 raster: a box through the eye plane is clipped (no holes, no wrap-around, depth >= near)', () => {
  const cam = cam3(192, 108, 50);
  const G = rasterG(dr(rig([box([3, -4, -20], [3, 3, 80], 'steel_bare')])), cam, { ss: 1 });
  let min = Infinity;
  for (let p = 0; p < G.W * G.H; p++) if (G.mat[p] >= 0) min = Math.min(min, G.depth[p]);
  assert.ok(min >= cam.near - 1e-3, `min depth ${min}`);
  // the near end reaches the frame edge; every row between its top and the bottom edge is filled at the right side (no holes)
  let holes = 0, rows = 0;
  for (let y = 60; y < 108; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < 192; x++) if (G.mat[y * 192 + x] >= 0) { if (a < 0) a = x; b = x; }
    if (a < 0) continue;
    rows++;
    for (let x = a; x <= b; x++) if (G.mat[y * 192 + x] < 0) holes++;
  }
  assert.ok(rows > 20 && holes === 0, `rows ${rows} holes ${holes}`);
  // nothing appears on the left half (wrap-around of vertices behind the eye)
  let left = 0;
  for (let p = 0; p < G.W * G.H; p++) if (G.mat[p] >= 0 && p % 192 < 60) left++;
  assert.equal(left, 0);
  assert.equal(clipNear([{ p: [0, 0, 1], b: [1, 0, 0] }, { p: [1, 0, 1], b: [0, 1, 0] }, { p: [0, 1, 1], b: [0, 0, 1] }], 3).length, 0);
});

test('fp3 raster: back faces are culled, mergeG keeps the nearer fragment, a card behind a box writes nothing', () => {
  const cam = cam3(192, 108, 50);
  const r = rig([box([0, 0, -30], [4, 4, 4], 'steel_bare')]);
  const D = dr(r);
  const flipped = D.map((d) => { const idx = d.idx.slice(); for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } return { ...d, idx }; });
  const Gf = rasterG(flipped, cam, { ss: 1 }), G = rasterG(D, cam, { ss: 1 });
  // reversed winding shows the far (back) faces only: depth at the centre is the back face
  assert.ok(Math.abs(Gf.depth[54 * 192 + 96] - 32) < 0.05);
  const G2 = rasterG(dr(rig([box([0, 0, -50], [10, 10, 2], 'wood_pale')])), cam, { ss: 1 });
  const M = mergeG(G2, G);
  assert.equal(M.mat[54 * 192 + 96], G.mat[54 * 192 + 96]);
  assert.ok(Math.abs(M.depth[54 * 192 + 96] - 28) < 0.05);
  const out = new Uint8ClampedArray(192 * 108 * 4), sp = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) };
  assert.equal(rasterCard(G, cam, [[-1, 1, -40], [1, 1, -40], [1, -1, -40], [-1, -1, -40]], sp, out), 0);
  assert.ok(rasterCard(G, cam, [[-1, 1, -20], [1, 1, -20], [1, -1, -20], [-1, -1, -20]], sp, out) > 100);
});

// ---------- step 2 ----------
const kit = () => { const def = gunModel('shotgun', { name: 'k' }); return { def, r: buildRig(null, def) }; };
function kitHip(W = 192, H = 108) {
  const { def, r } = kit();
  const h = placeHip((M) => drawableOfNodes(r.info, M), [W, H], {}, { muzzle: def.sockets.muzzle.at });
  const cam = cam3(W, H, h.fov);
  return { def, r, h, cam, G: rasterG(drawableOfNodes(r.info, m34(h.R, h.P)), cam), texel: autoTexel(h.depth, cam.f) };
}

test('fp3 style: light contract (top, near side and rear of a box on three ramp steps, top brightest)', () => {
  const W = 384, H = 216, cam = cam3(W, H, 50), R = hipRotation(PLACE3.toe_in, PLACE3.pitch, PLACE3.cant);
  const r = rig([box([0, 0, -10], [3.4, 6, 20], 'steel_parkerized', { bevel: 0.3 })]);
  const P = unproj3(cam, 0.7 * W, 0.8 * H, PLACE3.depth);
  const G = rasterG(drawableOfNodes(r.info, m34(R, P)), cam);
  const S = stylize(G, { texel: 0.15 });
  const RT = (n) => [R[0][0] * n[0] + R[1][0] * n[1] + R[2][0] * n[2], R[0][1] * n[0] + R[1][1] * n[1] + R[2][1] * n[2], R[0][2] * n[0] + R[1][2] * n[1] + R[2][2] * n[2]];
  const acc = { top: [], side: [], rear: [] };
  for (let p = 0; p < W * H; p++) {
    if (S.mat[p] < 0 || !G.flat[p] || S.flags[p]) continue;
    const g = RT([G.nrm[p * 3], G.nrm[p * 3 + 1], G.nrm[p * 3 + 2]]);
    if (g[1] > 0.9) acc.top.push(S.idx[p]); else if (g[0] < -0.9) acc.side.push(S.idx[p]); else if (g[2] > 0.9) acc.rear.push(S.idx[p]);
  }
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const t = med(acc.top), s = med(acc.side), b = med(acc.rear);
  assert.ok(acc.top.length > 20 && acc.side.length > 20 && acc.rear.length > 20, JSON.stringify([acc.top.length, acc.side.length, acc.rear.length]));
  assert.ok(t > s && t > b && s !== b, `top ${t} side ${s} rear ${b}`);
});

test('fp3 style: texel footprint stays 0.7-1.4 px at 20, 31, 60 and 100 cm', () => {
  const cam = cam3(384, 216, 50), texel = autoTexel(31, cam.f);
  for (const d of [20, 31, 60, 100]) {
    const r = rig([box([0, 0, -d - 1], [8, 8, 2], 'steel_bare')]);
    const G = rasterG(dr(r), cam), S = stylize(G, { texel });
    const p = 108 * 384 + 192, fp = (texel * 2 ** S.lod[p]) / (G.depth[p] / cam.f);
    assert.ok(fp >= 0.7 && fp <= 1.42, `depth ${d}: ${fp}`);
  }
});

test('fp3 style: colours come from the ramps + ink, alpha is 0 / 255, deterministic, capsule <= 4 colours', () => {
  const { G, texel } = kitHip();
  const wear = { level: 0.7, rust: 0.6, edge: 0.8, grime: 0.5, scratches: 0.5, seed: 7 };
  const a = stylize(G, { texel, wear }), b = stylize(G, { texel, wear });
  assert.deepEqual(a.rgba, b.rgba);
  const allowed = new Set();
  for (const m of MATS) for (const c of m.ramp) allowed.add((c[0] << 16) | (c[1] << 8) | c[2]);
  const ink = parseColor(INK); allowed.add((ink[0] << 16) | (ink[1] << 8) | ink[2]);
  for (let i = 0; i < a.rgba.length; i += 4) {
    assert.ok(a.rgba[i + 3] === 0 || a.rgba[i + 3] === 255);
    if (a.rgba[i + 3]) assert.ok(allowed.has((a.rgba[i] << 16) | (a.rgba[i + 1] << 8) | a.rgba[i + 2]));
  }
  // finger-sized capsule
  const cam = cam3(384, 216, 50);
  const r = rig([{ type: 'cylinder', r: 0.9, h: 7, segments: 12, rotate: [0, 0, 90], at: [3.5, 0, -30], texture: hex3('skin_mid') }]);
  const Gc = rasterG(drawableOfNodes(r.info, m34(I, [0, 0, 0]), undefined, { cls: () => 2 }), cam), Sc = stylize(Gc, { texel: 0.15 });
  assert.ok(paletteOf([Sc.rgba]).size <= 4, `capsule colours ${paletteOf([Sc.rgba]).size}`);
});

test('fp3 style: whole-pixel translation at constant depth shifts the image; wear changes pixels and adds rust; dither off', () => {
  const cam = cam3(192, 108, 50), r = rig([box([0, 0, -30], [8, 6, 0.5], 'wood_pale')]);
  const k = 5, dx = (k * 30.25) / cam.f; // front face at depth 30.25
  const A = stylize(rasterG(dr(r), cam), { texel: 0.15 }), B = stylize(rasterG(dr(r, I, [dx, 0, 0]), cam), { texel: 0.15 });
  let diff = 0, n = 0;
  for (let y = 0; y < 108; y++) for (let x = 0; x < 192 - k; x++) {
    const p = (y * 192 + x) * 4, q = (y * 192 + x + k) * 4;
    if (!A.rgba[p + 3] && !B.rgba[q + 3]) continue;
    n++; if (A.rgba[p] !== B.rgba[q] || A.rgba[p + 3] !== B.rgba[q + 3]) diff++;
  }
  assert.ok(n > 500 && diff / n < 0.02, `${diff}/${n}`);
  const { G, texel } = kitHip();
  const w0 = stylize(G, { texel }), w8 = stylize(G, { texel, wear: { level: 0.8, rust: 0.7, edge: 0.8, grime: 0.5, scratches: 0.5, seed: 3 } });
  let ch = 0, gun = 0, rust = false;
  for (let p = 0; p < G.W * G.H; p++) { if (G.mat[p] < 0) continue; gun++; if (w0.rgba[p * 4] !== w8.rgba[p * 4] || w0.rgba[p * 4 + 2] !== w8.rgba[p * 4 + 2]) ch++; if (w8.mat[p] === mat3('rust') || w8.mat[p] === mat3('rust_dark')) rust = true; }
  assert.ok(ch / gun >= 0.08 && rust, `changed ${ch / gun} rust ${rust}`);
  // dither: a curved surface spanning bands has checker pixels only with dither on
  const rc = rig([{ type: 'cylinder', r: 3, h: 12, segments: 16, rotate: [0, 0, 90], at: [6, 0, -30], texture: hex3('steel_bare') }]);
  const Gc = rasterG(dr(rc), cam);
  const on = stylize(Gc, { texel: 0.15 }), off = stylize(Gc, { texel: 0.15, dither: false });
  let d2 = 0; for (let i = 0; i < on.rgba.length; i += 4) if (on.rgba[i] !== off.rgba[i]) d2++;
  assert.ok(d2 > 0);
});

test('fp3 style: cleanup is idempotent on orphans and keeps wear texels; mergePalette reaches the cap; band map', () => {
  const { G, texel } = kitHip();
  const S = stylize(G, { texel, wear: { level: 0.7, rust: 0.6, edge: 0.8, seed: 7 } });
  const again = cleanup(G, S.mat, S.idx, S.flags);
  let changed = 0; for (let p = 0; p < S.idx.length; p++) if (again[p] !== S.idx[p] && !(S.flags[p] & 6)) changed++;
  assert.ok(changed <= S.idx.length * 0.002, `changed ${changed}`);
  const cols = [...paletteOf([S.rgba]).keys()];
  const m = mergePalette(cols, 8);
  assert.equal(new Set(cols.map((c) => m.get(c) ?? c)).size, Math.min(8, cols.length));
  assert.ok(Math.abs(Tband(0.42) - 0.375) < 1e-9 && Math.abs(Tband(0.86) - 0.875) < 1e-9);
});

// ---------- step 3: gun kit ----------
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelops.js';
import { gunDef3, realism3, archetypeBlocks, ARCHETYPES, patchBlocks, silhouetteIoU } from '../src/fp3gun.js';

const RP = JSON.parse(fs.readFileSync(new URL('./fixtures/fp3_rattlepipe.json', import.meta.url), 'utf8'));
const eng = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-fp3-')) });
const built = (spec) => { const g = gunDef3(spec); return { g, rig: buildRig(null, g.def) }; };

test('fp3 gun: Rattlepipe builds with sockets, moving nodes with poses, and passes realism', () => {
  const { g, rig } = built(RP);
  for (const s of ['grip', 'muzzle', 'eject', 'trigger', 'sight', 'front_sight', 'support', 'pump', 'mag_well']) assert.ok(g.def.sockets[s], s);
  for (const n of ['trigger', 'pump', 'bolt']) assert.ok(rig.info.byName.has(n), n);
  assert.ok(g.def.poses.pump_back && g.def.poses.trigger_pulled);
  const r = realism3(g, rig);
  assert.ok(r.pass, JSON.stringify(r.rules.filter((x) => !x.ok)));
});

test('fp3 gun: thin receiver fails R2, kit silhouettes fail R12, thin wire is thickened', () => {
  const bad = { ...RP, blocks: RP.blocks.map((b) => (b.kind === 'receiver' ? { ...b, w: 0.4 } : b)) };
  const { g, rig } = built(bad);
  assert.equal(realism3(g, rig).rules.find((x) => x.id === 'R2').ok, false);
  const kit = buildRig(null, gunModel('rifle', { name: 'kr' }));
  assert.equal(realism3(g, kit).rules.find((x) => x.id === 'R12').ok, false);
  assert.ok(silhouetteIoU(kit, kit) > 0.99);
  const w = gunDef3({ ...RP, blocks: [...RP.blocks, { kind: 'detail', type: 'wire', on: 'barrel', at: [20], len: 2, r: 0.05 }] });
  assert.ok(w.thickened.some((t) => t.startsWith('detail#6 tube r 0.05')), JSON.stringify(w.thickened));
});

test('fp3 gun: every archetype x 3 seeds builds and passes R1-R13; R12b warns until 2 blocks change', () => {
  for (const a of Object.keys(ARCHETYPES)) for (const seed of [1, 2, 3]) {
    const A = archetypeBlocks(a, seed);
    const { g, rig } = built({ name: a, class: A.class, blocks: A.blocks, archetype: a, seed });
    const r = realism3(g, rig);
    assert.ok(r.pass, `${a} ${seed}: ${JSON.stringify(r.rules.filter((x) => !x.ok && x.level === 'fail'))}`);
    assert.equal(r.rules.find((x) => x.id === 'R12b').ok, false);
    const edited = patchBlocks(A.blocks, { set: { grip: { material: 'wood_raw' } }, add: [{ kind: 'detail', type: 'sling_mount' }] });
    const e2 = built({ name: a, class: A.class, blocks: edited, archetype: a, seed });
    assert.ok(realism3(e2.g, e2.rig).rules.find((x) => x.id === 'R12b').ok);
  }
});

test('fp3 gun: fp_gun creates, set patches one block and keeps view3, unknown kind lists the valid ones, model ops work', () => {
  const e = eng();
  const r = e.run('fp_gun', RP);
  assert.ok(r.realism.pass && Buffer.isBuffer(r.image) && JSON.stringify({ ...r, image: 0 }).length <= 900);
  const def0 = e.run('model_info', { name: 'rattlepipe' });
  assert.ok(def0);
  e.run('model_update', { name: 'rattlepipe', fp: { ...modelDefsOf(e, 'rattlepipe').fp, view3: { arms: { glove: 'none' }, place: { depth: 30 }, solved: { x: 1 } } } });
  const r2 = e.run('fp_gun', { name: 'rattlepipe', set: { barrel: { len: 40 } } });
  const d = modelDefsOf(e, 'rattlepipe');
  assert.equal(d.fp.v3.blocks.find((b) => b.id === 'barrel').len, 40);
  assert.equal(d.fp.v3.blocks.find((b) => b.id === 'mag').len, 34);
  assert.deepEqual(d.fp.view3.arms, { glove: 'none' });
  assert.equal(d.fp.view3.solved, undefined);
  assert.ok(r2.realism);
  assert.throws(() => e.run('fp_gun', { name: 'x', blocks: [{ kind: 'barel' }] }), /receiver, barrel/);
  assert.throws(() => e.run('fp_gun', { name: 'x', blocks: [{ kind: 'barrel', lenght: 3 }] }), /unknown field "lenght".*len/);
  const pv = e.run('model_preview', { name: 'rattlepipe' });
  assert.ok(pv.image);
  // archetype path echoes the expanded blocks
  const ar = e.run('fp_gun', { name: 'starter', archetype: 'tape_smg' });
  assert.ok(Array.isArray(ar.blocks) && ar.realism.rules.some((x) => x.id === 'R12b'));
});

test('fp3 gun: decals add a textured plane on the receiver', () => {
  const e = eng();
  e.run('create', { name: 'tally', width: 8, height: 8 });
  e.run('draw', { canvas: 'tally', commands: [{ op: 'line', x1: 1, y1: 1, x2: 1, y2: 6, color: '#e0e0d0' }, { op: 'line', x1: 3, y1: 1, x2: 3, y2: 6, color: '#e0e0d0' }] });
  e.run('fp_gun', { ...RP, decals: [{ canvas: 'tally', on: 'receiver', face: 'left', at: [14, 3], size: 3 }] });
  const d = modelDefsOf(e, 'rattlepipe');
  assert.ok(d.parts.some((p) => p.type === 'plane' && p.texture === 'tally'));
});
function modelDefsOf(e, n) { return modelDefs(e).get(n); }
