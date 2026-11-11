// E1 review fixes: names inside repeated groups, per-copy edits, mirrored and sheared instances, scatter
// in a group frame, avoid in any order, undo history with delete / trash, empty areas as suggestions,
// dependants follow and block removal, sunk / inside / on-path checks, caps, unknown fields, sockets,
// scenes in scenes, style switch class, paging without rebuilding; and the fix loop: applying the fixes a
// check prints, literally, never loses a placement nobody asked to remove.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { parseGLB } from '../src/gltfcheck.js';
import { SCENE_STATS } from '../src/scene/report.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-scene2-'));
const engine = () => new Engine({ home: tmp() });
const near = (a, b, eps = 1e-3, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);
const S = { style: 'smooth', unwrap: false };
function kit(e) {
  e.run('model_create', { name: 'deck', ...S, class: 'structure', parts: [{ type: 'box', w: 20, h: 0.5, d: 20, color: '#dddddd' }] });
  e.run('model_create', { name: 'bench', ...S, parts: [{ type: 'box', w: 1.6, h: 0.45, d: 0.5, color: '#aa7744' }] });
  e.run('model_create', { name: 'planter', ...S, parts: [{ type: 'box', w: 2, h: 0.6, d: 1, color: '#eeeeee' }] });
  e.run('model_create', { name: 'tree', ...S, parts: [{ type: 'cylinder', r: 0.1, h: 2, segments: 6, color: '#553322' }, { type: 'box', w: 1.2, h: 1, d: 1.2, at: [0, 2, 0], color: '#44aa44' }] });
  e.run('model_create', { name: 'flower', ...S, parts: [{ type: 'cylinder', r: 0.05, h: 0.3, segments: 5, color: '#ff66aa' }] });
  e.run('model_create', { name: 'lamp', ...S, parts: [{ type: 'cylinder', r: 0.06, h: 3, segments: 6, color: '#cccccc' }], sockets: { head: { at: [0, 3, 0] } } });
  e.run('model_create', { name: 'crate', ...S, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
  e.run('model_create', { name: 'block', ...S, parts: [{ type: 'box', w: 3, h: 2, d: 3, color: '#777777' }] });
  e.run('model_create', { name: 'paving', ...S, parts: [{ type: 'box', w: 2, h: 0.1, d: 2, color: '#bbbbbb' }] });
  e.run('model_create', { name: 'asym', ...S, parts: [{ type: 'box', w: 1, h: 1, d: 1, color: '#3388ff' }, { type: 'wedge', w: 1, h: 0.6, d: 1, at: [1, 0, 0], turn: 1, color: '#ffcc00' }, { type: 'box', w: 0.4, h: 0.2, d: 0.4, at: [0, 1, 0], color: '#ff2222' }] });
}
const SC = (o = {}) => ({ style: 'smooth', overwrite: true, scene: { ground: 'deck', seed: 1, ...(o.scene || {}) }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, ...(o.parts || [])] });
function manifest(e, name, extra = {}) {
  const r = e.run('model_export', { name, path: path.join(tmp(), `${name}.glb`), ...extra });
  return { r, m: JSON.parse(fs.readFileSync(r.scene_manifest, 'utf8')), g: parseGLB(fs.readFileSync(r.file)) };
}
const at = (m, n) => { const p = m.placements.find((x) => x.name === n); assert.ok(p, `placement ${n} in ${m.placements.map((x) => x.name).join(', ')}`); return p; };
const has = (m, n) => m.placements.some((x) => x.name === n);

// ---------- glb world triangles (with EXT_mesh_gpu_instancing), winding kept ----------
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul4 = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
function trs(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = q;
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1];
}
const nodeM = (nd) => (nd.matrix ? nd.matrix : trs(nd.translation, nd.rotation, nd.scale));
const xf = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
/** Every drawn triangle in world space: {key (corners in winding order, rotated to start at the smallest), outward (winding agrees with the normals)}. */
function worldTris(g) {
  const J = g.json, out = [];
  const walk = (i, M) => {
    const nd = J.nodes[i], W = mul4(M, nodeM(nd));
    const inst = nd.extensions?.EXT_mesh_gpu_instancing;
    let mats = [I4];
    if (inst) { const T = g.accessor(inst.attributes.TRANSLATION), R = g.accessor(inst.attributes.ROTATION), Sc = g.accessor(inst.attributes.SCALE); mats = []; for (let k = 0; k < T.length / 3; k++) mats.push(trs([T[k * 3], T[k * 3 + 1], T[k * 3 + 2]], [R[k * 4], R[k * 4 + 1], R[k * 4 + 2], R[k * 4 + 3]], [Sc[k * 3], Sc[k * 3 + 1], Sc[k * 3 + 2]])); }
    if (nd.mesh !== undefined) for (const IM of mats) {
      const WM = mul4(W, IM);
      for (const p of J.meshes[nd.mesh].primitives) {
        const P = g.accessor(p.attributes.POSITION), N = g.accessor(p.attributes.NORMAL), I = p.indices !== undefined ? g.accessor(p.indices) : [...Array(P.length / 3).keys()];
        // normals: inverse transpose (cofactor / det)
        const a = WM, det = a[0] * (a[5] * a[10] - a[9] * a[6]) - a[4] * (a[1] * a[10] - a[9] * a[2]) + a[8] * (a[1] * a[6] - a[5] * a[2]);
        const nrm = (n) => { const c = [(a[5] * a[10] - a[6] * a[9]) * n[0] + (a[2] * a[9] - a[1] * a[10]) * n[1] + (a[1] * a[6] - a[2] * a[5]) * n[2], (a[6] * a[8] - a[4] * a[10]) * n[0] + (a[0] * a[10] - a[2] * a[8]) * n[1] + (a[2] * a[4] - a[0] * a[6]) * n[2], (a[4] * a[9] - a[5] * a[8]) * n[0] + (a[1] * a[8] - a[0] * a[9]) * n[1] + (a[0] * a[5] - a[1] * a[4]) * n[2]]; return c.map((v) => v / det); };
        for (let t = 0; t < I.length; t += 3) {
          const c = [0, 1, 2].map((q) => { const k = I[t + q]; return xf(WM, [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]]); });
          const e1 = c[1].map((v, q) => v - c[0][q]), e2 = c[2].map((v, q) => v - c[0][q]);
          const gn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          const vn = [0, 1, 2].map((q) => nrm([N[I[t + q] * 3], N[I[t + q] * 3 + 1], N[I[t + q] * 3 + 2]])).reduce((s, n) => s.map((v, q) => v + n[q]), [0, 0, 0]);
          const ks = c.map((p) => p.map((v) => (Math.round(v * 1000) / 1000 + 0).toFixed(3)).join(','));
          const m0 = ks.indexOf([...ks].sort()[0]);
          out.push({ key: [0, 1, 2].map((q) => ks[(m0 + q) % 3]).join(' '), outward: gn[0] * vn[0] + gn[1] * vn[1] + gn[2] * vn[2] > 0, area: Math.hypot(...gn) });
        }
      }
    }
    for (const ch of nd.children || []) walk(ch, W);
  };
  for (const s of J.scenes || [{ nodes: J.nodes.map((_, i) => i) }]) for (const r of s.nodes) walk(r, I4);
  return out.filter((t) => t.area > 1e-9);
}

// ---------- 1. names inside a repeated group ----------
test('1: inside a repeated group a sibling name means the same copy (bed -> bed_2), then outward; errors list the names given', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ parts: [
    { type: 'group', name: 'beds', at: [0, 0, 4], repeat: { row: { count: 3, step: 4 } }, parts: [{ type: 'model', model: 'planter', name: 'bed' }, { type: 'model', model: 'tree', name: 'shrub', on: 'bed' }] },
    { type: 'model', model: 'crate', name: 'c', on: 'bed_2', at: [0.7, 0, 4] },
  ] }) });
  const { m } = manifest(e, 's');
  for (const k of [1, 2, 3]) {
    near(at(m, `shrub_${k}`).at_m[0], at(m, `bed_${k}`).at_m[0], 1e-3, `shrub_${k} over bed_${k}`);
    near(at(m, `shrub_${k}`).at_m[1], 0.5 + 0.6, 1e-3, `shrub_${k} on its own bed`);
  }
  near(at(m, 'c').at_m[0], at(m, 'bed_2').at_m[0] + 0.7, 1e-3, 'outside the group, bed_2 is that copy');
  near(at(m, 'c').at_m[1], 1.1, 1e-3, 'on bed_2');
  const ck1 = e.run('model_check', { name: 's' });
  assert.equal(ck1.pass, true, JSON.stringify(ck1.issues));
  assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [{ type: 'group', name: 'beds', repeat: { row: { count: 2, step: 4 } }, parts: [{ type: 'model', model: 'planter', name: 'bed' }, { type: 'model', model: 'tree', name: 'shrub', on: 'bedd' }] }] }) }),
    /on "bedd" is not a placement, group or region here \(names you gave: deck, beds, bed, shrub; copies of a repeat are <name>_<k>, k from 1 \(e\.g\. bed_1\); inside a repeated group a sibling's plain name means the same copy's\)/);
  assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [{ type: 'model', model: 'crate', name: 'early', on: 'late' }, { type: 'model', model: 'planter', name: 'late' }] }) }), /"late" is placed later in the list: move it before this part/);
});

// ---------- 2. one copy edited on its own ----------
test('2: edits and fixes address one member of one copy (move, remove, on) without touching its group copy; no on on a group', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ parts: [{ type: 'group', name: 'beds', at: [0, 0, 4], repeat: { row: { count: 3, step: 4 } }, parts: [{ type: 'model', model: 'planter', name: 'bed' }, { type: 'model', model: 'tree', name: 'shrub', on: 'bed' }] }] }) });
  const before = manifest(e, 's').m;
  const u = e.run('model_update', { name: 's', set: { shrub_2: { move: [0.3, 0, 0] } }, remove: ['shrub_3'] });
  assert.match(u.edit_notes.join(' '), /shrub_2: this copy only \(overrides on "beds"\)/);
  const { m } = manifest(e, 's');
  near(at(m, 'shrub_2').at_m[0], at(before, 'shrub_2').at_m[0] + 0.3, 1e-3, 'shrub_2 moved');
  for (const n of ['shrub_1', 'bed_1', 'bed_2', 'bed_3']) assert.deepEqual(at(m, n).at_m, at(before, n).at_m, `${n} unchanged`);
  assert.ok(!has(m, 'shrub_3') && has(m, 'bed_3'), 'only shrub_3 removed; bed_3 (its group copy) stays');
  const stored = JSON.parse(fs.readFileSync(path.join(e.home, 'models', 's.json'), 'utf8'));
  assert.deepEqual(stored.parts[1].overrides, { shrub_2: { move: [0.3, 0, 0] }, shrub_3: { remove: true } }, 'stored on the group as overrides');
  // a floating copy: the fix names the copy, never the group, and never puts on on a group
  e.run('model_update', { name: 's', set: { shrub_1: { on: false, at: [0, 1.5, 0] } } });
  const ck = e.run('model_check', { name: 's' });
  const fl = ck.issues.find((x) => x.issue === 'floating');
  assert.equal(fl.name, 'shrub_1');
  assert.deepEqual(Object.keys(fl.fix.set), ['shrub_1'], JSON.stringify(fl.fix));
  e.run('model_update', { name: 's', ...fl.fix });
  assert.equal(e.run('model_check', { name: 's' }).pass, true);
  assert.throws(() => e.run('model_create', { name: 'g', ...SC({ parts: [{ type: 'group', name: 'gg', on: 'below', parts: [{ type: 'model', model: 'crate' }] }] }) }), /unknown option "on" on group gg/);
});

// ---------- 3 + 5. mirrored and sheared instances ----------
test('3, 5: mirrored copies export as a mirrored mesh under positive scales (front faces outward); a sheared copy is baked; instanced = merged', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'mir', ...SC({ parts: [
    { type: 'group', name: 'g', mirror: 'x', parts: [{ type: 'model', model: 'asym', name: 'a', at: [3, 0, 0] }] },
    { type: 'group', name: 'h', at: [0, 0, 4], scale: [2, 1, 1], parts: [{ type: 'model', model: 'asym', name: 'sh', at: [1, 0, 0], yaw: 45 }] },
  ] }) });
  const inst = manifest(e, 'mir'), merged = manifest(e, 'mir', { instances: false });
  const J = inst.g.json;
  const ms = J.nodes.find((n) => n.name === 'asym_mirror_set');
  assert.ok(ms && J.meshes[ms.mesh].name === 'asym_mirror', 'a second batch on a mirrored mesh');
  for (const n of J.nodes.filter((x) => x.extensions?.EXT_mesh_gpu_instancing)) {
    const sc = inst.g.accessor(n.extensions.EXT_mesh_gpu_instancing.attributes.SCALE);
    assert.ok([...sc].every((v) => v > 0), `${n.name}: every instance scale is positive (${[...sc]})`);
  }
  assert.ok(J.nodes.some((n) => n.name === 'sh' && n.extras?.baked), 'the sheared copy is baked in place');
  const a = worldTris(inst.g), b = worldTris(merged.g);
  assert.ok(a.every((t) => t.outward), `every instanced triangle faces outward (${a.filter((t) => !t.outward).length} do not)`);
  assert.deepEqual(a.map((t) => t.key).sort(), b.map((t) => t.key).sort(), 'the instanced export draws exactly the merged export');
});

// ---------- 4. scatter inside a (repeated) group ----------
test('4: a scatter inside a group uses the group frame; each repeat copy has its own seeded pattern', () => {
  const run = () => {
    const e = engine(); kit(e);
    e.run('model_create', { name: 's', ...SC({ parts: [
      { type: 'group', name: 'g', at: [5, 0, 5], repeat: { row: { count: 2, step: [-10, 0, 0] } }, parts: [{ type: 'scatter', name: 'fl', model: 'flower', within: [[-1, -1], [1, -1], [1, 1], [-1, 1]], count: 5, seed: 1 }] },
      { type: 'group', name: 'h', at: [-5, 0, -5], yaw: 90, parts: [{ type: 'model', model: 'planter', name: 'bed' }, { type: 'scatter', name: 'on_bed', model: 'flower', on: 'bed', count: 4, seed: 1 }] },
    ] }) });
    const { g } = manifest(e, 's');
    const n = g.json.nodes.find((x) => x.name === 'flower_set');
    const T = g.accessor(n.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION);
    return [...Array(T.length / 3).keys()].map((k) => [T[k * 3], T[k * 3 + 1], T[k * 3 + 2]]);
  };
  const pts = run();
  const c1 = pts.filter((p) => Math.abs(p[0] - 10) <= 1 && Math.abs(p[2] - 5) <= 1), c2 = pts.filter((p) => Math.abs(p[0]) <= 1 && Math.abs(p[2] - 5) <= 1);
  assert.equal(c1.length, 5, 'copy 1 (x 10): inside its own frame');
  assert.equal(c2.length, 5, 'copy 2 (x 0): inside its own frame');
  assert.notDeepEqual(c1.map((p) => [+(p[0] - 10).toFixed(3), +(p[2] - 5).toFixed(3)]), c2.map((p) => [+p[0].toFixed(3), +(p[2] - 5).toFixed(3)]), 'the copies do not repeat one pattern');
  const bed = pts.filter((p) => Math.abs(p[0] + 5) <= 0.5 + 1e-6 && Math.abs(p[2] + 5) <= 1 + 1e-6);
  assert.equal(bed.length, 4, 'on a bed inside a turned group: on the bed (1 m wide in x after the 90 degree turn)');
  for (const p of bed) near(p[1], 1.1, 1e-3, 'on the bed top');
  assert.deepEqual(run(), pts, 'deterministic');
});

// ---------- 6. avoid in any order; one fix per scatter ----------
test('6: avoid may name a placement later in the list; overlaps of one scatter come as one issue with one fix', () => {
  const e = engine(); kit(e);
  const c = e.run('model_create', { name: 's', ...SC({ parts: [
    { type: 'scatter', name: 'fl', model: 'crate', on: 'deck', count: 60, min_distance: 0.8, avoid: ['late'], seed: 2 },
    { type: 'model', model: 'block', name: 'late', at: [3, 0, 3] },
    { type: 'model', model: 'block', name: 'b1', at: [-4, 0, -4] }, { type: 'model', model: 'block', name: 'b2', at: [-4, 0, 4] },
  ] }) });
  assert.equal(c.scene.scatter[0].placed, 60);
  const { g } = manifest(e, 's');
  const n = g.json.nodes.find((x) => x.name === 'crate_set'), T = g.accessor(n.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION);
  for (let k = 0; k < T.length / 3; k++) assert.ok(!(Math.abs(T[k * 3] - 3) < 1.5 + 0.25 && Math.abs(T[k * 3 + 2] - 3) < 1.5 + 0.25), 'no crate in the later block');
  const ck = e.run('model_check', { name: 's' });
  const ov = ck.issues.filter((x) => x.issue === 'overlap' && /^fl \(/.test(x.a));
  assert.equal(ov.length, 1, 'one issue for the scatter');
  assert.match(ov[0].b, /b1/); assert.match(ov[0].b, /b2/);
  assert.deepEqual(ov[0].fix.set.fl.avoid.sort(), ['b1', 'b2', 'late'], 'one avoid list with both');
  e.run('model_update', { name: 's', ...ov[0].fix });
  assert.equal(e.run('model_check', { name: 's' }).pass, true);
});

// ---------- 7. history follows delete / trash ----------
test('7: the undo history goes to the trash with the model and comes back on restore; a new model under the name starts clean', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ parts: [{ type: 'model', model: 'bench', name: 'b', at: [1, 0, 1] }] }) });
  e.run('model_update', { name: 's', set: { b: { move: [1, 0, 0] } } });
  const hf = path.join(e.home, 'models', 's.history');
  assert.ok(fs.existsSync(hf));
  const d = e.run('model_delete', { name: 's' });
  assert.ok(!fs.existsSync(hf), 'the history left with the model');
  e.run('cleanup_restore', { ids: [d.trash] });
  assert.ok(fs.existsSync(hf), 'restored with it');
  assert.equal(e.run('model_update', { name: 's', undo: true }).undone, true, 'undo works after the restore');
  e.run('model_update', { name: 's', set: { b: { move: [1, 0, 0] } } });
  e.run('model_delete', { name: 's' });
  e.run('model_create', { name: 's', ...SC({ parts: [{ type: 'model', model: 'crate', name: 'c' }] }) });
  assert.throws(() => e.run('model_update', { name: 's', undo: true }), /no earlier version/, 'the new s does not undo into the old one');
});

// ---------- 8. empty areas ----------
test('8: an empty quadrant is a suggestion (no command, no <model> placeholder); open areas count as used; small scenes get none', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'small_deck', ...S, class: 'structure', parts: [{ type: 'box', w: 8, h: 0.5, d: 8, color: '#dddddd' }] });
  const nw = [{ type: 'model', model: 'block', name: 'b1', at: [-6, 0, -6] }, { type: 'model', model: 'block', name: 'b2', at: [-3, 0, -7] }];
  e.run('model_create', { name: 'q', ...SC({ parts: nw }) });
  const ck = e.run('model_check', { name: 'q' });
  assert.equal(ck.pass, true, 'empty space is not an issue');
  assert.ok(ck.suggestions.length >= 2 && ck.suggestions.every((s) => !s.fix && !/<model>/.test(s.suggest)), JSON.stringify(ck.suggestions));
  const se = ck.suggestions.find((s) => s.quadrant === 'SE (+x,+z)');
  assert.ok(se, 'SE is suggested');
  // declare the east half open: no suggestion there any more
  e.run('model_update', { name: 'q', scene: { open: [[[0, -10], [10, -10], [10, 10], [0, 10]]] } });
  assert.ok(!(e.run('model_check', { name: 'q' }).suggestions || []).some((s) => /\+x/.test(s.quadrant)), 'open area respected');
  e.run('model_create', { name: 'tiny', style: 'smooth', overwrite: true, scene: { ground: 'deck' }, parts: [{ type: 'model', model: 'small_deck', name: 'deck' }, { type: 'model', model: 'crate', name: 'c', at: [-3, 0, -3] }] });
  assert.equal(e.run('model_check', { name: 'tiny' }).suggestions, undefined, 'an 8 m scene: no quadrant suggestions');
});

// ---------- 9. dependants follow, block removal ----------
test('9: objects on a moved object move with it (next_to too); removing a target with dependants says how', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ parts: [
    { type: 'model', model: 'planter', name: 'bed', at: [5, 0, 0] },
    { type: 'model', model: 'tree', name: 't', at: [5.5, 0, 0], on: 'bed' },
    { type: 'model', model: 'bench', name: 'b', next_to: 'bed', side: '+x', gap: 0.5 },
  ] }) });
  const m0 = manifest(e, 's').m;
  const u = e.run('model_update', { name: 's', set: { bed: { move: [0, 0, 3] } } });
  assert.match(u.edit_notes.join(' '), /t stand on bed: moved with it/);
  const m1 = manifest(e, 's').m;
  for (const n of ['bed', 't', 'b']) { near(at(m1, n).at_m[2], at(m0, n).at_m[2] + 3, 1e-3, `${n} z`); near(at(m1, n).at_m[0], at(m0, n).at_m[0], 1e-3, `${n} x`); }
  assert.throws(() => e.run('model_update', { name: 's', remove: ['bed'] }), /t \(on "bed"\), b \(next_to "bed"\) depend on what you remove\. Remove them too: remove:\["bed","t","b"\]; or re-seat them first: set:\{"t":\{"on":"below"\},"b":\{"next_to":null\}\}/);
  e.run('model_update', { name: 's', remove: ['bed', 't', 'b'] });
  assert.ok(!has(manifest(e, 's').m, 'bed'));
});

// ---------- 10, 11. sunk, inside ----------
test('10, 11: sunk deeper than the class allows is reported with the depth (seating within tolerance passes); an object hidden inside another is flagged', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'sk', ...SC({ parts: [
    { type: 'model', model: 'planter', name: 'bed', at: [3, 0, 3] }, { type: 'model', model: 'tree', name: 't', at: [3, -0.3, 3], on: 'bed' },
    { type: 'model', model: 'paving', name: 'pav', at: [-3, 0, 3] }, { type: 'model', model: 'lamp', name: 'l', at: [-3, -0.02, 3], on: 'pav' },
    { type: 'model', model: 'block', name: 'blk', at: [-3, 0, -3] }, { type: 'model', model: 'crate', name: 'hidden', at: [-3, 0.8, -3], float: true },
  ] }) });
  const ck = e.run('model_check', { name: 'sk' });
  const sunk = ck.issues.filter((x) => x.issue === 'sunk');
  assert.deepEqual(sunk.map((x) => [x.name, x.depth_m, x.into]), [['t', 0.3, 'bed']], 'the tree 0.3 m into its bed; the lamp 2 cm into its paving is seated');
  assert.deepEqual(sunk[0].fix, { set: { t: { move: [0, 0.3, 0] } } }, 'lift it (not float:true)');
  const ins = ck.issues.find((x) => x.issue === 'overlap' && x.inside);
  assert.ok(ins && ins.a === 'hidden' && ins.b === 'blk', JSON.stringify(ck.issues));
  e.run('model_update', { name: 'sk', ...sunk[0].fix });
  assert.ok(!e.run('model_check', { name: 'sk' }).issues.some((x) => x.issue === 'sunk'));
});

// ---------- 12. scatter_short keeps the user's spacing ----------
test('12: a scatter shortfall fix keeps a min_distance the user set and asks for the count that fits', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ regions: undefined, scene: { regions: [{ name: 'L', polygon: [[-9, -9], [9, -9], [9, -3], [-3, -3], [-3, 9], [-9, 9]] }] }, parts: [{ type: 'scatter', name: 'cr', model: 'crate', on: 'L', count: 500, min_distance: 2, seed: 1 }] }) });
  const x = e.run('model_check', { name: 's' }).issues.find((i) => i.issue === 'scatter_short');
  assert.ok(x.fix && x.fix.set.cr.count < 500 && x.fix.set.cr.min_distance === undefined, JSON.stringify(x));
  assert.match(x.or, /min_distance 2 m kept \(it is yours\)/);
  e.run('model_update', { name: 's', ...x.fix });
  assert.equal(e.run('model_check', { name: 's' }).pass, true);
});

// ---------- 13. unknown fields ----------
test('13: unknown fields are errors with "did you mean"; facing with yaw says which wins; there is no redo', () => {
  const e = engine(); kit(e);
  const bad = (p, re) => assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [p] }) }), re);
  bad({ type: 'model', model: 'crate', name: 'c', rotation: [0, 45, 0] }, /unknown option "rotation" on placement c \(part 1\) \(did you mean "rotate"\?\)/);
  bad({ type: 'model', model: 'crate', name: 'c', positon: [0, 0, 0] }, /unknown option "positon" .*did you mean "at"\?/);
  bad({ type: 'model', model: 'crate', name: 'c', snap: 'deck' }, /unknown option "snap" .*did you mean "on"\?/);
  bad({ type: 'scatter', model: 'crate', on: 'deck', count: 3, spacing: 1 }, /unknown option "spacing" on scatter/);
  bad({ type: 'model', model: 'crate', repeat: { row: { count: 2, stpe: 1 } } }, /unknown option "stpe" on .* repeat\.row \(did you mean "step"\?\)/);
  const r = e.run('model_create', { name: 's', ...SC({ parts: [{ type: 'model', model: 'bench', name: 'b', facing: [0, 5], yaw: 30 }] }) });
  assert.match(r.scene.notes.join(' '), /b: facing and yaw are both set; facing wins/);
  assert.throws(() => e.run('model_update', { name: 's', redo: true }), /there is no redo/);
  assert.throws(() => e.run('model_update', { name: 's', sett: { b: { move: [1, 0, 0] } } }), /unknown option "sett" on update \(did you mean "set"\?\)/);
});

// ---------- 14. sockets ----------
test('14: socket names survive export; the manifest lists them; a zone file carries only its own sockets', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ scene: { zones: [{ name: 'north', polygon: [[-10, -10], [10, -10], [10, -1], [-10, -1]] }, { name: 'south', polygon: [[-10, 1], [10, 1], [10, 10], [-10, 10]] }] }, parts: [
    { type: 'model', model: 'lamp', name: 'ln', at: [0, 0, -5] }, { type: 'model', model: 'lamp', name: 'ls', at: [0, 0, 5] },
  ] }) });
  const { r, m, g } = manifest(e, 's');
  const names = g.json.nodes.map((n) => n.name);
  // smooth exports name sockets exactly (<placement>_<socket>); the manifest lists the names the glb has
  assert.ok(names.includes('ln_head') && names.includes('ls_head'), names.join(', '));
  assert.deepEqual(m.sockets.map((s) => [s.node, s.placement, s.socket]).sort(), [['ln_head', 'ln', 'head'], ['ls_head', 'ls', 'head']]);
  for (const s of m.sockets) assert.ok(names.includes(s.node), s.node);
  const north = parseGLB(fs.readFileSync(path.join(path.dirname(r.file), 's.north.glb'))).json.nodes.map((n) => n.name);
  assert.ok(north.includes('ln_head') && !north.includes('ls_head'), north.join(', '));
});

// ---------- 15, 16. scene in a scene, caps ----------
test('15, 16: a scene placed in a scene says it was merged; caps are stated (overlaps 200+, scatter over 20000)', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'inner', ...SC({ parts: [{ type: 'model', model: 'bench', name: 'b' }] }) });
  const r = e.run('model_create', { name: 'outer', style: 'smooth', scene: { seed: 1 }, parts: [{ type: 'model', model: 'inner', name: 'in', at: [0, 0, 0] }] });
  assert.match(r.scene.notes.join(' '), /inner is itself a scene: placed here as one merged mesh \(its own placements are not instanced inside this scene/);
  const p = e.run('model_create', { name: 'pile', ...SC({ parts: [{ type: 'model', model: 'crate', name: 'cr', repeat: { grid: { count: [20, 20], step: [0.4, 0.4] } } }, { type: 'scatter', name: 'f', model: 'flower', on: 'deck', count: 25000, min_distance: 0.02, seed: 1 }] }) });
  assert.equal(p.scene.issues.overlap, '200+ (first 200 listed)');
  assert.deepEqual([p.scene.scatter[0].asked, p.scene.scatter[0].cap], [25000, 20000]);
  const ck = e.run('model_check', { name: 'pile', page: 99 });
  assert.ok(ck.issues.concat(e.run('model_check', { name: 'pile' }).issues).some((x) => x.issue === 'scatter_cap' && x.cap === 20000) || p.scene.issues.scatter_cap === 1, 'scatter cap issue');
});

// ---------- 17. along corners, objects on a path ----------
test('17: along side both keeps copies off the path at corners; an object standing on a path is flagged with a fix', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ scene: { paths: [{ name: 'L', points: [[-8, -8], [6, -8], [6, 8]], width: 2 }] }, parts: [
    { type: 'model', model: 'lamp', name: 'lp', repeat: { along: { path: 'L', spacing: 1.5, side: 'both', offset: 1.5 } } },
    { type: 'model', model: 'bench', name: 'on_it', at: [0, 0, -8] },
  ] }) });
  const { m } = manifest(e, 's');
  const segD = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz))); return Math.hypot(x - a[0] - dx * u, z - a[1] - dz * u); };
  for (const l of m.placements.filter((p) => /^lp_\d+$/.test(p.name))) {
    const d = Math.min(segD(l.at_m[0], l.at_m[2], [-8, -8], [6, -8]), segD(l.at_m[0], l.at_m[2], [6, -8], [6, 8]));
    assert.ok(d >= 1.5 - 1e-3, `${l.name} ${d.toFixed(3)} m from the path (offset 1.5)`);
  }
  const ck = e.run('model_check', { name: 's' });
  const op = ck.issues.find((x) => x.issue === 'on_path');
  assert.ok(op && op.name === 'on_it' && op.fix, JSON.stringify(ck.issues));
  assert.ok(!ck.issues.some((x) => x.issue === 'on_path' && /^lp_/.test(x.name)), 'copies made along the path are not on it');
  e.run('model_update', { name: 's', ...op.fix });
  assert.ok(!e.run('model_check', { name: 's' }).issues.some((x) => x.issue === 'on_path'));
});

// ---------- 18. style switch ----------
test('18: a scene switched to smooth becomes a structure (not a prop)', () => {
  const e = engine();
  e.run('model_create', { name: 'deck', unwrap: false, parts: [{ type: 'box', w: 1280, h: 16, d: 640, color: '#dddddd' }] });
  e.run('model_create', { name: 's', scene: { ground: 'deck' }, parts: [{ type: 'model', model: 'deck', name: 'deck' }] });
  const u = e.run('model_update', { name: 's', style: 'smooth' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(e.home, 'models', 's.json'), 'utf8')).class, 'structure');
  assert.match(u.style_notes.join(' '), /class set to "structure"/);
  assert.ok(!(u.warnings || []).some((w) => /implausible for class prop/.test(w)), JSON.stringify(u.warnings));
});

// ---------- 19. paging from the cache ----------
test('19: check pages come from the cached issue list (memory and disk): no second report for the same scene', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'pile', ...SC({ parts: [{ type: 'model', model: 'bench', name: 'b', repeat: { row: { count: 30, step: 0.2 } } }] }) });
  const p1 = e.run('model_check', { name: 'pile' });
  const n0 = SCENE_STATS.reports;
  const p2 = e.run('model_check', { name: 'pile', page: 2 });
  assert.equal(SCENE_STATS.reports, n0, 'page 2 made no new report');
  const fresh = new Engine({ home: e.home });
  const p3 = fresh.run('model_check', { name: 'pile', page: 3 });
  assert.equal(SCENE_STATS.reports, n0, 'a fresh engine pages from the disk cache');
  assert.ok(fs.existsSync(path.join(e.home, 'cache', 'scene-check', 'pile.json')));
  assert.notDeepEqual(p1.issues, p2.issues); assert.match(p3.page, /^3\//);
});

// ---------- reviewer mutations ----------
test('mutations: mirror sign in instance transforms, a scatter in a placed object is an overlap, at[1] lifts above an on surface', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'm', ...SC({ parts: [{ type: 'group', name: 'g', mirror: 'z', parts: [{ type: 'model', model: 'asym', name: 'a', at: [0, 0, 3] }] }] }) });
  const { g } = manifest(e, 'm');
  const T = (nm) => { const n = g.json.nodes.find((x) => x.name === nm); return g.accessor(n.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION); };
  near(T('asym_set')[2], 3, 1e-4, 'original at +z'); near(T('asym_mirror_set')[2], -3, 1e-4, 'mirror at -z');
  e.run('model_create', { name: 'o', ...SC({ parts: [{ type: 'model', model: 'block', name: 'blk' }, { type: 'scatter', name: 'f', model: 'flower', on: 'deck', count: 200, seed: 3 }] }) });
  const ov = e.run('model_check', { name: 'o' }).issues.find((x) => x.issue === 'overlap');
  assert.ok(ov && /^f \(\d+ instances\)$/.test(ov.a) && ov.b === 'blk', JSON.stringify(ov));
  e.run('model_create', { name: 'h', ...SC({ parts: [{ type: 'model', model: 'planter', name: 'bed' }, { type: 'model', model: 'crate', name: 'c', on: 'bed', at: [0, 0.2, 0] }] }) });
  near(at(manifest(e, 'h').m, 'c').at_m[1], 0.5 + 0.6 + 0.2, 1e-3, 'at[1] above the bed surface');
});

// ---------- the fix loop ----------
/** Follow every printed fix literally (merged into one update per round) until the check passes. */
function fixLoop(e, name, rounds = 6) {
  const names = () => { const g = parseGLB(fs.readFileSync(e.run('model_export', { name, path: path.join(tmp(), `${name}.glb`) }).file)); return new Set(g.json.nodes.flatMap((n) => n.extras?.names || (n.extras?.scene_model ? [n.name] : [])).filter((n) => !n.includes('#'))); }; // scatter instances (<scatter>#<k>) may change
  const start = names(), asked = new Set();
  let last = null;
  for (let r = 0; r < rounds; r++) {
    last = e.run('model_check', { name });
    if (last.pass) break;
    const fixes = last.issues.filter((x) => x.fix).map((x) => x.fix);
    if (!fixes.length) break;
    const upd = { name };
    for (const f of fixes) { if (f.set) upd.set = { ...(upd.set || {}), ...f.set }; if (f.remove) { upd.remove = [...(upd.remove || []), ...f.remove]; for (const n of f.remove) asked.add(n); } if (f.add) upd.add = [...(upd.add || []), ...f.add]; }
    e.run('model_update', upd);
  }
  const lost = [...start].filter((n) => !names().has(n) && !asked.has(n));
  return { lost, pass: e.run('model_check', { name }).pass, last };
}
function marketStreet(e, shrubOn) {
  const P = (parts) => ({ unwrap: false, origin: 'bottom', parts });
  e.run('model_create', { name: 'ms_street', ...P([{ type: 'box', w: 1280, h: 8, d: 448, color: '#9a8f80' }, { type: 'box', w: 1280, h: 6, d: 96, at: [0, 8, -176], color: '#b8ad9c' }, { type: 'box', w: 1280, h: 6, d: 96, at: [0, 8, 176], color: '#b8ad9c' }]) });
  e.run('model_create', { name: 'ms_stall', ...P([{ type: 'box', w: 96, h: 32, d: 48, color: '#7a5030' }, { type: 'cylinder', r: 2, h: 80, at: [-44, 0, -20], color: '#444' }, { type: 'cylinder', r: 2, h: 80, at: [44, 0, -20], color: '#444' }, { type: 'cylinder', r: 2, h: 80, at: [-44, 0, 20], color: '#444' }, { type: 'cylinder', r: 2, h: 80, at: [44, 0, 20], color: '#444' }, { type: 'box', w: 104, h: 4, d: 60, at: [0, 80, 0], color: '#d04040' }]) });
  e.run('model_create', { name: 'ms_planter', ...P([{ type: 'box', w: 48, h: 20, d: 48, color: '#6a6a70' }, { type: 'box', w: 40, h: 2, d: 40, at: [0, 20, 0], color: '#4a3020' }]) });
  e.run('model_create', { name: 'ms_shrub', ...P([{ type: 'cylinder', r: 14, h: 28, r_top: 4, segments: 8, color: '#3a7a3a' }]) });
  e.run('model_create', { name: 'ms_lamp', ...P([{ type: 'cylinder', r: 3, h: 110, color: '#333' }, { type: 'box', w: 16, h: 8, d: 16, at: [0, 110, 0], color: '#ffe080' }]) });
  e.run('model_create', { name: 'ms_crate', ...P([{ type: 'box', w: 24, h: 24, d: 24, color: '#a07040' }]) });
  return e.run('model_create', { name: 'ms_scene', scene: { ground: 'street', seed: 7, paths: [{ name: 'road', points: [[-600, 0], [600, 0]], width: 256 }], regions: [{ name: 'north_walk', polygon: [[-620, -220], [620, -220], [620, -132], [-620, -132]] }] }, parts: [
    { type: 'model', model: 'ms_street', name: 'street' },
    { type: 'model', model: 'ms_stall', name: 'stall', at: [0, 0, -190], repeat: { row: { count: 8, step: 140 } } },
    { type: 'group', name: 'beds', at: [0, 0, 180], repeat: { row: { count: 6, step: 200 } }, parts: [{ type: 'model', model: 'ms_planter', name: 'bed' }, { type: 'model', model: 'ms_shrub', name: 'shrub', on: shrubOn }] },
    { type: 'model', model: 'ms_lamp', name: 'lamp', repeat: { along: { path: 'road', spacing: 160, side: 'both' } } },
    { type: 'scatter', name: 'crates', model: 'ms_crate', on: 'north_walk', count: 30, min_distance: 40, avoid: ['stall'], seed: 5 },
    { type: 'model', model: 'ms_crate', name: 'crate_pile', at: [300, 0, 40], on: 'stall_3', rotate: [0, 45, 0] },
  ] });
}
test('fix loop: applying the printed fixes literally never loses a placement nobody asked to remove (market street, both shrub variants; a faults scene)', () => {
  for (const shrubOn of ['bed', 'bed_1']) {
    const e = engine();
    marketStreet(e, shrubOn);
    const r = fixLoop(e, 'ms_scene');
    assert.deepEqual(r.lost, [], `shrubs on ${shrubOn}: nothing lost`);
    assert.equal(r.pass, true, `shrubs on ${shrubOn}: the loop ends clean (${JSON.stringify(r.last?.issues)})`);
  }
  const e = engine(); kit(e);
  e.run('model_create', { name: 'f', ...SC({ parts: [
    { type: 'model', model: 'planter', name: 'p1', at: [-6, 0, -6] }, { type: 'model', model: 'tree', name: 't1', at: [-6, 0, -6], on: 'p1' },
    { type: 'model', model: 'planter', name: 'p2', at: [6, 0, -6] }, { type: 'model', model: 'bench', name: 'ba', at: [6, 0, -5.5] },
    { type: 'model', model: 'bench', name: 'bf', at: [-6, 1.2, 4], on: false },
    { type: 'model', model: 'lamp', name: 'out', at: [13, 0, -6] },
    { type: 'group', name: 'row', at: [0, 0, 6], repeat: { row: { count: 4, step: 0.3 } }, parts: [{ type: 'model', model: 'bench', name: 'rb' }] },
    { type: 'model', model: 'block', name: 'blk', at: [3, 0, 2] }, { type: 'model', model: 'crate', name: 'in_blk', at: [3, 0.8, 2], float: true },
    { type: 'scatter', name: 'fl', model: 'flower', on: 'deck', count: 120, seed: 4 },
  ] }) });
  const r = fixLoop(e, 'f', 8);
  assert.deepEqual(r.lost, [], 'faults scene: nothing lost');
});
