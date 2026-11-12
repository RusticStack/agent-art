// Scene documents (package E1): placement in metres, relative placement, groups and repeats, seeded
// scatter with rules, paths / regions / zones, instancing end to end (memory, glb, packages/three loader),
// feedback in numbers with one fix per issue, edits by name with undo, export with a manifest and zones,
// the places help topic, and classic layouts unchanged byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Engine } from '../src/engine.js';
import { parseGLB, validateGLB } from '../src/gltfcheck.js';
import { helpText, TOPICS } from '../src/docs.js';
import { isScene } from '../src/scene/expand.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-scene-'));
const engine = () => new Engine({ home: tmp() });
const near = (a, b, eps = 1e-3, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);

/** Pieces in metres: a 20 x 0.5 x 20 deck, a bench, a planter, a tree, a flower, a lamp with a head socket, a crate. */
function kit(e) {
  const S = { style: 'smooth', unwrap: false };
  e.run('model_create', { name: 'deck', ...S, class: 'structure', parts: [{ type: 'box', w: 20, h: 0.5, d: 20, color: '#dddddd' }] });
  e.run('model_create', { name: 'bench', ...S, parts: [{ type: 'box', w: 1.6, h: 0.45, d: 0.5, color: '#aa7744' }] });
  e.run('model_create', { name: 'planter', ...S, parts: [{ type: 'box', w: 2, h: 0.6, d: 1, color: '#eeeeee' }] });
  e.run('model_create', { name: 'tree', ...S, parts: [{ type: 'cylinder', r: 0.1, h: 2, segments: 6, color: '#553322' }, { type: 'box', w: 1.2, h: 1, d: 1.2, at: [0, 2, 0], color: '#44aa44' }] });
  e.run('model_create', { name: 'flower', ...S, parts: [{ type: 'cylinder', r: 0.05, h: 0.3, segments: 5, color: '#ff66aa' }] });
  e.run('model_create', { name: 'lamp', ...S, parts: [{ type: 'cylinder', r: 0.06, h: 3, segments: 6, color: '#cccccc' }], sockets: { head: { at: [0, 3, 0] } } });
  e.run('model_create', { name: 'crate', ...S, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
}
const SC = (o = {}) => ({ style: 'smooth', overwrite: true, scene: { ground: 'deck', seed: 1, ...(o.scene || {}) }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, ...(o.parts || [])] });
/** Export a scene and read its manifest (placements: name, model, at_m, yaw). */
function manifest(e, name, extra = {}) {
  const r = e.run('model_export', { name, path: path.join(tmp(), `${name}.glb`), ...extra });
  return { r, m: JSON.parse(fs.readFileSync(r.scene_manifest, 'utf8')), g: parseGLB(fs.readFileSync(r.file)), buf: fs.readFileSync(r.file) };
}
const at = (m, n) => { const p = m.placements.find((x) => x.name === n); assert.ok(p, `placement ${n} in ${m.placements.map((x) => x.name).join(', ')}`); return p; };

test('placement in metres: at + yaw, on (drops onto the surface below), next_to + gap, facing, anchors (socket, top)', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ parts: [
    { type: 'model', model: 'planter', name: 'bed', at: [5, 0, 0] },
    { type: 'model', model: 'tree', name: 't', at: [5, 0, 0], on: 'bed' },
    { type: 'model', model: 'bench', name: 'b', next_to: 'bed', side: '+x', gap: 0.5 },
    { type: 'model', model: 'lamp', name: 'l1', at: [-5, 0, 0], facing: [0, 10] },
    { type: 'model', model: 'crate', name: 'c1', on: 'l1.head' },
    { type: 'model', model: 'crate', name: 'c2', at: [0, 0.2, 0], on: 'bed.top' },
    { type: 'model', model: 'bench', name: 'y', at: [-2, 0, -3], yaw: 30 },
    { type: 'model', model: 'crate', name: 'hang', at: [0, 4, -6], float: true },
  ] }) });
  const { m } = manifest(e, 's');
  near(at(m, 'bed').at_m[1], 0.5, 1e-3, 'bed on the deck top');
  near(at(m, 't').at_m[1], 1.1, 1e-3, 'tree on the planter top (0.5 deck + 0.6 planter)');
  near(at(m, 'b').at_m[0], 6 + 0.5 + 0.8, 1e-3, 'bench next_to the bed: its edge 0.5 m from the bed edge');
  near(at(m, 'b').at_m[2], 0, 1e-3, 'centred on the other axis');
  near(at(m, 'l1').yaw, (Math.atan2(5, 10) * 180) / Math.PI, 1e-2, 'lamp faces the point');
  assert.deepEqual(at(m, 'c1').at_m.map((v) => +v.toFixed(3)), [-5, 3.5, 0], 'crate on the lamp head socket');
  assert.deepEqual(at(m, 'c2').at_m.map((v) => +v.toFixed(3)), [5, 1.3, 0], 'crate on the bed top anchor, 0.2 m above');
  near(at(m, 'y').yaw, 30, 1e-2, 'yaw');
  near(at(m, 'hang').at_m[1], 4, 1e-6, 'float: no drop');
  assert.ok(isScene({ parts: [{ type: 'model', model: 'x', on: 'a' }] }) && !isScene({ parts: [{ type: 'model', model: 'x', at: [1, 2, 3], turn: 1 }] }), 'plain layouts are not scenes');
});

test('groups and repeats: a group moves as one; mirror; row / grid / ring / along copies with names; skip', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ scene: { paths: [{ name: 'walk', points: [[-8, 6], [8, 6]], width: 2 }] }, parts: [
    { type: 'group', name: 'east', at: [5, 0, -5], yaw: 90, parts: [{ type: 'model', model: 'bench', name: 'e1', at: [1, 0, 0] }, { type: 'model', model: 'bench', name: 'e2', at: [-1, 0, 0] }] },
    { type: 'group', name: 'pair', at: [-6, 0, -6], mirror: 'x', parts: [{ type: 'model', model: 'crate', name: 'pc', at: [1.5, 0, 0] }] },
    { type: 'model', model: 'crate', name: 'row', at: [0, 0, 2], repeat: { row: { count: 3, step: 1 } } },
    { type: 'model', model: 'crate', name: 'gr', at: [0, 0, -2], repeat: { grid: { count: [2, 3], step: [1, 1] } } },
    { type: 'model', model: 'bench', name: 'rb', at: [-4, 0, 3], repeat: { ring: { count: 4, r: 3, face: 'in' } } },
    { type: 'model', model: 'lamp', name: 'lp', repeat: { along: { path: 'walk', spacing: 5, side: 'both', offset: 1.5 } } },
  ] }) });
  let { m } = manifest(e, 's');
  // group yaw 90: local +x -> world -z
  near(at(m, 'e1').at_m[0], 5, 1e-3); near(at(m, 'e1').at_m[2], -6, 1e-3, 'e1 rotated with the group');
  near(at(m, 'pc').at_m[0], -4.5, 1e-3); near(at(m, 'pc_mx').at_m[0], -7.5, 1e-3, 'mirrored copy across the group origin');
  assert.deepEqual(['row_1', 'row_2', 'row_3'].map((n) => +at(m, n).at_m[0].toFixed(3)), [-1, 0, 1], 'row centred on at');
  assert.equal(m.placements.filter((p) => /^gr_\d+$/.test(p.name)).length, 6, 'grid 2 x 3');
  for (let k = 1; k <= 4; k++) near(Math.hypot(at(m, `rb_${k}`).at_m[0] + 4, at(m, `rb_${k}`).at_m[2] - 3), 3, 1e-3, `ring copy ${k} at r 3`);
  const lamps = m.placements.filter((p) => /^lp_\d+$/.test(p.name));
  assert.equal(lamps.length, 6, 'along 16 m at 5 m from 2.5 m: 3 stations x 2 sides');
  for (const l of lamps) near(Math.abs(l.at_m[2] - 6), 1.5, 1e-3, 'lamps 1.5 m off the path line');
  // move the group as one; skip one ring copy by name
  const r = e.run('model_update', { name: 's', set: { east: { move: [1, 0, 0] } }, remove: ['rb_2'] });
  assert.match(r.edit_notes.join(' '), /rb_2: removed \(this copy only; overrides on "rb"\)/);
  ({ m } = manifest(e, 's'));
  near(at(m, 'e1').at_m[0], 6, 1e-3, 'group moved by 1 m'); near(at(m, 'e2').at_m[0], 6, 1e-3);
  assert.ok(!m.placements.some((p) => p.name === 'rb_2') && m.placements.some((p) => p.name === 'rb_3'), 'copy 2 removed, the others keep their names');
});

test('scatter: seeded and deterministic, rules (min_distance, avoid path / object, slope_max, density), instances not copies', () => {
  const run = (seed, extra = {}) => {
    const e = engine(); kit(e);
    e.run('model_create', { name: 'tilt', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 6, h: 0.2, d: 6, rotate: [30, 0, 0], color: '#777777' }] });
    const c = e.run('model_create', { name: 's', ...SC({ scene: { paths: [{ name: 'walk', points: [[-10, 0], [10, 0]], width: 2 }] }, parts: [
      { type: 'model', model: 'bench', name: 'b', at: [4, 0, 4] },
      { type: 'scatter', name: 'fl', models: { flower: 1 }, on: 'deck', count: 60, min_distance: 0.5, avoid: ['walk', 'b'], clearance: 0.2, seed, ...extra },
    ] }) });
    return { e, c, ...manifest(e, 's') };
  };
  const a = run(3), b = run(3), d = run(4);
  const sa = a.c.scene.scatter[0];
  assert.equal(sa.placed, 60); assert.equal(sa.requested, 60);
  assert.ok(sa.rejected.avoid > 0, 'some darts hit the path or the bench');
  assert.equal(a.buf.toString('base64'), b.buf.toString('base64'), 'same seed, same glb bytes');
  assert.notEqual(a.buf.toString('base64'), d.buf.toString('base64'), 'another seed, another scatter');
  // the instances themselves: one mesh, 60 transforms; min_distance and the path keep-out hold
  const node = a.g.json.nodes.find((n) => n.extras?.scene_model === 'flower');
  const T = a.g.accessor(node.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION);
  assert.equal(T.length / 3, 60);
  const pts = []; for (let i = 0; i < T.length; i += 3) pts.push([T[i], T[i + 2]]);
  for (let i = 0; i < pts.length; i++) {
    assert.ok(Math.abs(pts[i][1]) >= 1 + 0.2 - 1e-4, `flower ${i} clear of the 2 m path (+0.2 m clearance): z ${pts[i][1]}`);
    for (let j = i + 1; j < pts.length; j++) assert.ok(Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) >= 0.5 - 1e-4, 'min_distance');
  }
  assert.equal(a.g.json.meshes.filter((x) => x.name === 'flower').length, 1, 'one flower mesh in the file');
  // density per 100 m2: 400 m2 deck, 10 per 100 m2 -> about 40 (minus the path and the bench)
  const dn = run(5, { count: undefined, density: 10 }).c.scene.scatter[0];
  assert.ok(dn.requested >= 30 && dn.requested <= 42, `density count ${dn.requested}`);
  // slope_max: a 30 degree board takes nothing at 20 degrees, everything at 40
  const e = engine(); kit(e);
  e.run('model_create', { name: 'tilt', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 6, h: 0.2, d: 6, rotate: [30, 0, 0], color: '#777777' }] });
  const steep = (max) => e.run('model_create', { name: 'sl', ...SC({ parts: [{ type: 'model', model: 'tilt', name: 'ramp', at: [0, 3, 0], float: true }, { type: 'scatter', model: 'flower', on: 'ramp', count: 10, slope_max: max, min_distance: 0.1, seed: 1 }] }) }).scene.scatter[0];
  const s20 = steep(20), s40 = steep(40);
  assert.equal(s20.placed, 0); assert.ok(s20.rejected.slope > 0, 'rejected by slope');
  assert.equal(s40.placed, 10);
});

test('instancing end to end: one mesh + N transforms in memory, EXT_mesh_gpu_instancing in the glb, merged and node fallbacks, honest counts, the three loader', async () => {
  const e = engine(); kit(e);
  const c = e.run('model_create', { name: 's', ...SC({ parts: [
    { type: 'model', model: 'bench', name: 'b', at: [2, 0, 2], repeat: { grid: { count: [3, 3], step: [2, 2] } } },
    { type: 'scatter', model: 'flower', on: 'deck', count: 50, min_distance: 0.3, avoid: ['b'], seed: 2 },
  ] }) });
  const tri = (n) => e.run('model_info', { name: n }).triangles;
  const unique = tri('deck') + tri('bench') + tri('flower'), drawn = tri('deck') + 9 * tri('bench') + 50 * tri('flower');
  assert.deepEqual([c.scene.triangles.unique, c.scene.triangles.drawn], [unique, drawn], 'reply: unique and drawn triangles');
  assert.equal(c.triangles, drawn, 'the model summary counts what is drawn');
  // glb: one mesh per placed model, one instancing node per set
  const x = manifest(e, 's');
  assert.ok(x.g.json.extensionsUsed.includes('EXT_mesh_gpu_instancing'));
  assert.equal(x.g.json.meshes.length, 3, 'deck, bench, flower');
  const counts = Object.fromEntries(x.g.json.nodes.filter((n) => n.extensions?.EXT_mesh_gpu_instancing).map((n) => [n.extras.scene_model, x.g.accessor(n.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION).length / 3]));
  assert.deepEqual(counts, { deck: 1, bench: 9, flower: 50 });
  assert.equal(x.r.triangles, drawn); assert.deepEqual(x.r.scene_triangles, { unique, drawn });
  assert.equal(validateGLB(x.buf).ok ?? true, true);
  assert.deepEqual(x.g.json.asset.extras.scene, { mode: 'gpu', sets: 3, instances: 60 });
  // fallbacks: merged (one mesh, no extension), nodes (roblox / minimal: a node per placement)
  const mg = manifest(e, 's', { instances: false });
  assert.ok(!(mg.g.json.extensionsUsed || []).includes('EXT_mesh_gpu_instancing') && mg.g.json.meshes.length === 1, 'merged');
  assert.equal(mg.r.triangles, drawn);
  const nd = manifest(e, 's', { profile: 'minimal' });
  assert.ok(!(nd.g.json.extensionsUsed || []).includes('EXT_mesh_gpu_instancing'));
  assert.equal(nd.g.json.nodes.filter((n) => n.extras?.scene_model === 'flower').length, 50, 'one node per flower');
  assert.equal(nd.g.json.meshes.length, 3, 'still one mesh per model');
  // the packages/three loader: InstancedMesh, the same counts (textures stripped: GLTFLoader needs a DOM for images)
  let loadAsset;
  try { ({ loadAsset } = await import('../packages/three/src/loader.js')); } catch { return; }
  const { json, bin } = parseGLB(x.buf);
  const j2 = structuredClone(json);
  for (const m of j2.materials || []) { if (m.pbrMetallicRoughness) delete m.pbrMetallicRoughness.baseColorTexture; delete m.emissiveTexture; delete m.normalTexture; delete m.occlusionTexture; }
  delete j2.textures; delete j2.images; delete j2.samplers;
  let js = Buffer.from(JSON.stringify(j2)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + js.length + bin.length, 8);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(js.length, 0); c1.writeUInt32LE(0x4e4f534a, 4);
  const c2 = Buffer.alloc(8); c2.writeUInt32LE(bin.length, 0); c2.writeUInt32LE(0x004e4942, 4);
  const asset = await loadAsset(Buffer.concat([h, c1, js, c2, Buffer.from(bin)]));
  assert.deepEqual(asset.meta.scene, { mode: 'gpu', sets: 3, instances: 60 });
  assert.equal(asset.instancing.instances, 60, 'InstancedMesh counts');
  assert.equal(asset.instancing.drawnTriangles, drawn, 'drawn triangles agree with the reply');
  assert.equal(asset.instancing.uniqueTriangles, unique, 'stored triangles agree with the reply');
  asset.dispose();
});

test('feedback: overlap, floating, off ground and scatter shortfall are found, an empty quadrant is a suggestion; each fix clears its issue; pages; plan map', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 'small', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 0.2, d: 1, color: '#777777' }] });
  const c = e.run('model_create', { name: 'f', ...SC({ parts: [
    { type: 'model', model: 'planter', name: 'p1', at: [-6, 0, -6] }, { type: 'model', model: 'tree', at: [-6, 0, -6], on: 'p1' },
    { type: 'model', model: 'planter', name: 'p2', at: [6, 0, -6] }, { type: 'model', model: 'planter', name: 'p3', at: [-6, 0, 6] },
    { type: 'model', model: 'bench', name: 'ba', at: [6, 0, -5.5] },
    { type: 'model', model: 'bench', name: 'bf', at: [-6, 1.2, 4], on: false },
    { type: 'model', model: 'lamp', name: 'out', at: [13, 0, -6] },
    { type: 'model', model: 'small', name: 'pad', at: [-3, 0, 3] },
    { type: 'scatter', name: 'many', model: 'flower', on: 'pad', count: 40, min_distance: 0.4, seed: 1 },
  ] }) });
  const ck = e.run('model_check', { name: 'f' });
  const by = (k) => ck.issues.filter((x) => x.issue === k);
  assert.equal(ck.pass, false);
  assert.deepEqual([by('overlap')[0].a, by('overlap')[0].b].sort(), ['ba', 'p2']);
  assert.ok(by('overlap')[0].depth_m > 0.03);
  assert.deepEqual(by('floating').map((x) => [x.name, x.gap_m]), [['bf', 0.7]], 'on:false keeps y 1.2: 0.7 m over the 0.5 m deck');
  assert.equal(by('off_ground')[0].name, 'out');
  assert.equal(ck.suggestions[0].quadrant, 'SE (+x,+z)');
  assert.ok(!ck.suggestions[0].fix && /mark it open on purpose: update \{scene:\{open:/.test(ck.suggestions[0].suggest), 'a suggestion in words, not a command');
  assert.ok(ck.issues.every((x) => x.fix), `every issue here has a checked fix: ${JSON.stringify(ck.issues.filter((x) => !x.fix))}`);
  assert.equal(by('scatter_short')[0].name, 'many');
  assert.ok(ck.plan.rows.length > 4 && Object.values(ck.plan.legend).includes('ba'), 'plan map with names');
  assert.ok(c.scene.first_issues.length === 3 && c.scene.issues.overlap === 1, 'the create reply carries counts and the first fixes');
  // apply every fix as given: the next check passes
  const fixes = ck.issues.map((x) => x.fix);
  const patch = { set: {}, add: [], remove: [] };
  for (const f of fixes) { Object.assign(patch.set, f.set || {}); patch.add.push(...(f.add || [])); patch.remove.push(...(f.remove || [])); }
  const u = e.run('model_update', { name: 'f', ...patch });
  assert.equal(u.scene.issues, 'none', JSON.stringify(u.scene.first_issues));
  assert.equal(e.run('model_check', { name: 'f' }).pass, true);
  // pages: 30 stacked benches = many overlaps, 12 per page
  e.run('model_create', { name: 'pile', ...SC({ parts: [{ type: 'model', model: 'bench', at: [0, 0, 0], repeat: { row: { count: 30, step: 0.2 } } }] }) });
  const p1 = e.run('model_check', { name: 'pile' }), p2 = e.run('model_check', { name: 'pile', page: 2 });
  assert.match(p1.page, /^1\/\d+$/); assert.ok(Number(p1.page.split('/')[1]) >= 2);
  assert.equal(p1.issues.length, 12); assert.match(p1.next_page, /page:2/);
  assert.notDeepEqual(p2.issues, p1.issues);
});

test('feedback in metres for a pixel scene too (edits in px)', () => {
  const e = engine();
  e.run('model_create', { name: 'deck', unwrap: false, parts: [{ type: 'box', w: 320, h: 16, d: 320, color: '#dddddd' }] });
  e.run('model_create', { name: 'crate', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#886644' }] });
  const c = e.run('model_create', { name: 's', scene: { ground: 'deck' }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'crate', name: 'a', at: [0, 0, 0] }, { type: 'model', model: 'crate', name: 'b', at: [16, 0, 0] }] });
  assert.deepEqual(c.scene.bounds_m.size, [10, 1.5, 10]);
  const ov = e.run('model_check', { name: 's' }).issues.find((x) => x.issue === 'overlap');
  near(ov.depth_m, 0.5, 0.05, 'depth in metres');
  assert.ok(Math.abs(Object.values(ov.fix.set)[0].move[0]) > 16, `move in px: ${JSON.stringify(ov.fix)}`);
});

test('edits by name: move, turn, replace model (keeps the transform), remove, a child in a group, undo', () => {
  const e = engine(); kit(e);
  e.run('model_create', { name: 's', ...SC({ parts: [
    { type: 'model', model: 'bench', name: 'b1', at: [1, 0, 1] },
    { type: 'group', name: 'g', at: [-4, 0, 0], parts: [{ type: 'model', model: 'crate', name: 'gc', at: [1, 0, 0] }] },
    { type: 'model', model: 'crate', name: 'gone', at: [3, 0, 3] },
  ] }) });
  e.run('model_update', { name: 's', set: { b1: { move: [2, 0, 0], yaw: 45 }, gc: { at: [0, 0, 2] } } });
  e.run('model_update', { name: 's', set: { b1: { model: 'planter' } }, remove: ['gone'] });
  let { m } = manifest(e, 's');
  const b1 = at(m, 'b1');
  assert.equal(b1.model, 'planter', 'model replaced');
  assert.deepEqual([+b1.at_m[0].toFixed(3), +b1.at_m[2].toFixed(3), +b1.yaw.toFixed(3)], [3, 1, 45], 'transform kept');
  assert.deepEqual(at(m, 'gc').at_m.map((v) => +v.toFixed(3)), [-4, 0.5, 2], 'a child inside a group, edited by name');
  assert.ok(!m.placements.some((p) => p.name === 'gone'));
  assert.throws(() => e.run('model_update', { name: 's', set: { nope: { at: [0, 0, 0] } } }), /no part or placement "nope" \(names you gave: deck, b1/);
  const u = e.run('model_update', { name: 's', undo: true });
  assert.equal(u.undone, true);
  ({ m } = manifest(e, 's'));
  assert.equal(at(m, 'b1').model, 'bench', 'undo restores the model');
  assert.ok(m.placements.some((p) => p.name === 'gone'), 'and the removed placement');
  e.run('model_update', { name: 's', undo: true });
  ({ m } = manifest(e, 's'));
  near(at(m, 'b1').at_m[0], 1, 1e-3, 'two undos: back to the start');
  assert.throws(() => e.run('model_update', { name: 's', undo: true }), /no earlier version/);
  // the history file is not a model: a fresh process lists only real models
  assert.ok(new Engine({ home: e.home }).run('model_list').models.every((x) => typeof x.name === 'string'), 'no stray model from the undo history');
});

test('export: zones as separate files with a manifest; sockets and walkable tags kept', () => {
  const e = engine(); kit(e);
  const r = manifest(e, (e.run('model_create', { name: 's', ...SC({ scene: { paths: [{ name: 'walk', points: [[-9, 0], [9, 0]], width: 2 }], regions: [{ name: 'lawn', polygon: [[-9, 2], [9, 2], [9, 9], [-9, 9]] }], zones: [{ name: 'north', polygon: [[-10, -10], [10, -10], [10, -1], [-10, -1]] }, { name: 'south', polygon: [[-10, 1], [10, 1], [10, 10], [-10, 10]] }] }, parts: [
    { type: 'model', model: 'lamp', name: 'ln', at: [0, 0, -5] }, { type: 'model', model: 'lamp', name: 'ls', at: [0, 0, 5] },
    { type: 'model', model: 'bench', name: 'bn', at: [3, 0, -5], walkable: true },
    { type: 'scatter', model: 'flower', on: 'lawn', count: 20, seed: 1 },
  ] }) }), 's'));
  const { m } = r;
  assert.deepEqual(m.zones.map((z) => [z.name, z.instances]), [['north', 2], ['south', 21], ['rest', 1]], 'the deck (centre outside both zones) goes to rest');
  for (const z of m.zones) assert.ok(fs.existsSync(path.join(path.dirname(r.r.file), z.file)), z.file);
  const zg = parseGLB(fs.readFileSync(path.join(path.dirname(r.r.file), 's.north.glb')));
  assert.equal(zg.json.asset.extras.scene.zone, 'north');
  assert.deepEqual(m.walkable.sort(), ['bn', 'deck']);
  assert.ok(r.g.json.nodes.some((n) => n.extras?.walkable && n.extras.scene_model === 'bench'), 'walkable set node');
  assert.ok(r.g.json.nodes.filter((n) => /socket|head/.test(n.name)).length >= 2, `socket marker nodes: ${r.g.json.nodes.map((n) => n.name).join(', ')}`);
  assert.deepEqual(m.paths[0].points_m, [[-9, 0], [9, 0]]); assert.equal(m.paths[0].width_m, 2);
  assert.equal(m.regions[0].name, 'lawn');
});

test('errors say the fix: unknown on / next_to / along path, duplicate names, missing ground placement', () => {
  const e = engine(); kit(e);
  assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [{ type: 'model', model: 'bench', on: 'nothing' }] }) }), /on "nothing" is not a placement, group or region here \(names you gave: deck; copies of a repeat are <name>_<k>/);
  assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [{ type: 'model', model: 'bench', next_to: 'nothing' }] }) }), /next_to "nothing" is not a placement, group or region here/);
  assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [{ type: 'model', model: 'bench', repeat: { along: { path: 'p', spacing: 2 } } }] }) }), /along.path "p" is not a scene path .*add scene:\{paths/);
  assert.throws(() => e.run('model_create', { name: 'x', ...SC({ parts: [{ type: 'model', model: 'bench', name: 'a' }, { type: 'model', model: 'crate', name: 'a' }] }) }), /name "a" is used twice/);
  assert.throws(() => e.run('model_create', { name: 'x', style: 'smooth', scene: { ground: 'floor' }, parts: [{ type: 'model', model: 'bench' }] }), /scene.ground "floor" is not a placement name/);
});

test('classic layouts are byte-identical (model parts with at / turn / cell / mirror / array, instances, mining colony)', () => {
  // digests recorded on next/3d before the scene package (C:/dev-overflow/claude-tmp/E1/layout-digest.mjs)
  const e = engine();
  const h = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
  e.run('create', { name: 'stone', width: 16 });
  e.run('draw', { canvas: 'stone', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#8a8478' }, { op: 'rect', x: 2, y: 3, w: 4, h: 2, color: '#4a463e' }] });
  e.run('model_create', { name: 'wall_a', parts: [{ type: 'wall', w: 32, h: 64, d: 8, texture: 'stone' }] });
  e.run('model_create', { name: 'crate', unwrap: false, parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#aa7744' }], sockets: { top: { at: [0, 16, 0] } } });
  e.run('model_create', { name: 'lay', parts: [
    { type: 'model', model: 'wall_a', cell: [0, 0, 0] }, { type: 'model', model: 'wall_a', cell: [1, 0, 0], turn: 1 },
    { type: 'model', model: 'crate', at: [40, 0, 20], rotate: [0, 30, 0], scale: 1.5 }, { type: 'model', model: 'crate', at: [-40, 0, 20], mirror: 'x' },
    { type: 'model', model: 'crate', at: [0, 0, 60], array: { count: 3, step: [20, 0, 0] } }, { type: 'box', w: 64, h: 4, d: 64, color: '#555555' },
  ] });
  const home = tmp(), out = {};
  for (const [k, a] of Object.entries({ merged: {}, instances: { instances: true }, three: { profile: 'three' } })) out[`glb_${k}`] = h(fs.readFileSync(e.run('model_export', { name: 'lay', path: path.join(home, `lay_${k}.glb`), ...a }).file));
  e.run('model_generate', { kind: 'mining_colony', name: 'col', seed: 3 });
  out.glb_colony = h(fs.readFileSync(e.run('model_export', { name: 'col', path: path.join(home, 'col.glb'), instances: true }).file));
  out.preview = h(e.run('model_preview', { name: 'lay', views: ['game'], size: 96 }).image);
  assert.deepEqual(out, { glb_merged: 'f51751c2924dfb41', glb_instances: '5a8d89cb05625887', glb_three: 'f51751c2924dfb41', glb_colony: 'a16803cea478caed', preview: '95553bbc42a84cae' });
});

test('help: the places topic has the ten-step workflow, the call budget, and an example scene that builds clean', () => {
  const t = helpText({ topic: 'places' });
  assert.equal(t, TOPICS.places);
  assert.match(t, /a plaza in 10 calls \(Opus 5\.5\), 15 \(Sonnet 5\.5\)/);
  for (let i = 1; i <= 10; i++) assert.match(t, new RegExp(`\\n${i}\\. `), `step ${i}`);
  const ex = JSON.parse(t.slice(t.indexOf('Example: ') + 9));
  const e = engine();
  const S = { style: 'smooth', unwrap: false };
  e.run('model_create', { name: 'platform', ...S, class: 'structure', parts: [{ type: 'box', w: 40, h: 0.6, d: 24, color: '#dddddd' }] });
  e.run('model_create', { name: 'fountain', ...S, parts: [{ type: 'cylinder', r: 1.5, h: 0.8, segments: 12, color: '#bbccdd' }] });
  e.run('model_create', { name: 'bench', ...S, parts: [{ type: 'box', w: 1.6, h: 0.45, d: 0.5, color: '#aa7744' }] });
  e.run('model_create', { name: 'lamp', ...S, parts: [{ type: 'cylinder', r: 0.06, h: 3, segments: 6, color: '#cccccc' }] });
  e.run('model_create', { name: 'planter', ...S, parts: [{ type: 'box', w: 3, h: 0.6, d: 2, color: '#eeeeee' }] });
  e.run('model_create', { name: 'tree', ...S, parts: [{ type: 'cylinder', r: 0.12, h: 2.5, segments: 6, color: '#553322' }, { type: 'box', w: 1.4, h: 1.2, d: 1.4, at: [0, 2.5, 0], color: '#44aa44' }] });
  for (const f of ['flower_a', 'flower_b']) e.run('model_create', { name: f, ...S, parts: [{ type: 'cylinder', r: 0.04, h: 0.3, segments: 5, color: '#ff66aa' }] });
  const r = e.run('model_create', ex);
  assert.ok(r.scene.objects > 130, `${r.scene.objects} objects`);
  assert.equal(r.scene.by_model.lamp, 12);
});

test('F1 scatter prefers walk-tagged surfaces and never lands on roofs or crowns unless on names the object', () => {
  const e = engine();
  const S = { style: 'smooth', unwrap: false };
  e.run('model_create', { name: 'hall', ...S, class: 'structure', parts: [{ type: 'platform', name: 'deck', r: 8, thickness: 0.5 }, { type: 'canopy_roof', name: 'roof', span: 12, h: 4, supports: 'masts' }] });
  e.run('model_create', { name: 'slab', ...S, class: 'structure', parts: [{ type: 'box', w: 16, h: 0.5, d: 16, color: '#dddddd' }, { type: 'canopy_roof', name: 'roof', span: 12, h: 4, supports: 'masts', at: [0, 0.5, 0] }] });
  e.run('model_create', { name: 'pot', ...S, parts: [{ type: 'box', w: 0.5, h: 0.4, d: 0.5, color: '#886644' }] });
  const potY = (ground, extra) => {
    const r = e.run('model_create', { name: `s_${ground}`, style: 'smooth', overwrite: true, scene: { ground, seed: 1 }, parts: [{ type: 'model', model: ground, name: ground }, { type: 'scatter', name: 'pots', model: 'pot', count: 30, min_distance: 0.8, ...extra }] });
    const ex = e.run('model_export', { name: `s_${ground}`, path: path.join(tmp(), `${ground}.glb`), instances: false });
    const j = parseGLB(fs.readFileSync(ex.file)).json;
    const mi = j.materials.findIndex((m) => /886644/.test(m.name || ''));
    const a = j.accessors[j.meshes.flatMap((m) => m.primitives).find((p) => p.material === mi).attributes.POSITION];
    return { top: a.max[1], r: r.scene };
  };
  // a ground with walk areas: pots stand on the deck (0.4 m pots on y 0), not on the canopy roof (4 m up)
  for (const extra of [{}, { on: 'below' }]) {
    const { top, r } = potY('hall', extra);
    assert.ok(top < 0.5, `pots on the deck, top at ${top} m ${JSON.stringify(extra)}`);
    assert.equal(r.scatter[0].placed, 30);
    assert.ok((r.notes || []).some((n) => /scatter pots: placed on the walk-tagged surfaces of hall/.test(n) && /on:"<name>"/.test(n)), JSON.stringify(r.notes));
  }
  // no walk areas: the roof is left out all the same, and the note says so
  const s = potY('slab', {});
  assert.ok(s.top < 1, `pots on the slab, top at ${s.top} m`);
  assert.ok((s.r.notes || []).some((n) => /placed on the top surfaces \(roofs, crowns and tower tops of slab left out\)/.test(n)), JSON.stringify(s.r.notes));
  // naming the object puts pots on any surface of it, roof included, as before (and no note)
  const named = potY('slab', { on: 'slab' });
  assert.ok(named.top > 4, `on:"slab" still reaches the roof: ${named.top}`);
  assert.equal(named.r.notes, undefined);
  // a ground without walk areas or roofs: no change and no note
  e.run('model_create', { name: 'flat', ...S, class: 'structure', parts: [{ type: 'box', w: 16, h: 0.5, d: 16, color: '#dddddd' }] });
  const f = potY('flat', {});
  assert.ok(f.top < 1.5 && f.r.notes === undefined, JSON.stringify(f.r.notes));
});

test('F1 scene and plant replies carry no prop detail advice: scenes are judged on objects, triangles drawn and draw calls', () => {
  const e = engine(); kit(e);
  const c = e.run('model_create', { name: 'g', ...SC({ parts: [{ type: 'model', model: 'bench', name: 'b1', at: [2, 0, 0] }, { type: 'model', model: 'bench', name: 'b2', at: [4, 0, 0] }] }) });
  assert.doesNotMatch(c.budget.verdict, /room for detail|greeble/);
  assert.match(c.budget.verdict, /^scene: 3 objects, \d+ triangles drawn \(\d+ unique\), \d+ draw calls; within the structure budget of 1000000 triangles drawn$/);
  // over the class budget: the advice is about placements, not segments
  e.run('model_create', { name: 'ball', style: 'smooth', unwrap: false, parts: [{ type: 'cylinder', r: 0.5, h: 1, segments: 200, color: '#aa7744' }] });
  const o = e.run('model_create', { name: 'heavy', ...SC({ parts: [{ type: 'model', model: 'ball', name: 'x', at: [3, 0, 0], repeat: { row: { count: 40, step: 0.5 } } }] }), class: 'prop' });
  assert.match(o.budget.verdict, /over the prop budget by \d+ triangles drawn/);
  assert.ok(o.warnings.some((w) => /fewer placements, lower-poly models/.test(w)) && !o.warnings.some((w) => /lower segments, decimate|greeble/.test(w)), JSON.stringify(o.warnings));
  // a plant next to other parts: no greeble advice either (a plain prop keeps its advice)
  const p = e.run('model_create', { name: 'pot', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 0.5, d: 1, color: '#ffffff' }, { type: 'tree', name: 't', at: [0, 0.5, 0] }] });
  assert.doesNotMatch(p.budget.verdict, /greeble|room for detail/);
  const b = e.run('model_create', { name: 'plain', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 0.5, d: 1, color: '#ffffff' }] });
  assert.match(b.budget.verdict, /room for detail \(bevels, segments, greebles\)/);
});

test('F1 draw-call estimate = what the export writes: primitives and materials, with and without the palette atlas', () => {
  const e = engine(); kit(e);
  const M = (v) => v / 32;
  const POD = { type: 'hull', id: 'pod', name: 'pod', length: M(200), at: [0, M(50), 0], plan: [[0, M(10)], [0.2, M(26)], [0.6, M(28)], [0.85, M(18)], [1, M(4)]], profile: [[0, M(30), M(14)], [0.25, M(48), 0], [0.6, M(52), 0], [0.9, M(30), M(10)], [1, M(20), M(16)]], section: 'soft_box', color: '@base' };
  e.run('model_create', { name: 'ship', style: 'smooth', class: 'vehicle_small', unwrap: false, livery: 'navy', parts: [POD, { type: 'ship_wing', name: 'wing', at: { anchor: 'pod.bottom' }, root_x: M(26), span: M(100), root: M(70), tip: M(28) }, { type: 'ship_canopy', name: 'canopy', at: { anchor: 'pod.top_front' }, len: M(50), w: M(28), h: M(16) }] });
  const counts = (g) => ({ primitives: (g.json ?? g).meshes.reduce((s, m) => s + m.primitives.length, 0), materials: (g.json ?? g).materials.length });
  const check = (name, extra, why) => {
    const { r, g } = manifest(e, name, extra);
    const got = counts(g);
    assert.deepEqual({ instanced: r.draw_calls.instanced, merged: r.draw_calls.merged }, { instanced: got.primitives, merged: got.materials }, `${why}: export reply vs glb`);
    return got;
  };
  // a scene with a liveried ship exports with the palette atlas: the create reply says the same as the glb
  const c = e.run('model_create', { name: 'fleet', ...SC({ parts: [{ type: 'model', model: 'ship', name: 's1', at: [0, 0, 0] }, { type: 'model', model: 'ship', name: 's2', at: [8, 0, 0] }, { type: 'model', model: 'crate', name: 'c1', at: [-8, 0, 0] }] }) });
  const atlasCounts = check('fleet', {}, 'atlas');
  assert.deepEqual({ instanced: c.scene.draw_calls.instanced, merged: c.scene.draw_calls.merged }, { instanced: atlasCounts.primitives, merged: atlasCounts.materials }, 'create reply vs glb (atlas)');
  assert.ok(atlasCounts.materials <= 3, `plain colours share the atlas: ${atlasCounts.materials} materials`);
  // the same scene exported without the atlas: every colour is its own material, and the export reply says so
  const off = check('fleet', { atlas: false }, 'no atlas');
  assert.ok(off.materials > atlasCounts.materials, `${off.materials} > ${atlasCounts.materials}`);
  // plain pieces: no atlas, a primitive per colour of each placed model
  const p = e.run('model_create', { name: 'garden', ...SC({ parts: [{ type: 'model', model: 'tree', name: 't1', at: [3, 0, 0] }, { type: 'model', model: 'tree', name: 't2', at: [6, 0, 0] }, { type: 'model', model: 'bench', name: 'b', at: [0, 0, 5] }] }) });
  const plain = check('garden', {}, 'plain');
  assert.deepEqual({ instanced: p.scene.draw_calls.instanced, merged: p.scene.draw_calls.merged }, { instanced: plain.primitives, merged: plain.materials }, 'create reply vs glb (plain)');
  // a styled project: atlas:true writes the project palette (every role swatch) too
  e.run('project_create', { name: 'pf', style: 'clean_frontier' });
  e.run('model_create', { name: 'pf_box', style: 'smooth', unwrap: false, project: 'pf', parts: [{ type: 'box', w: 1, h: 1, d: 1, texture: '@base' }, { type: 'box', w: 0.2, h: 0.2, d: 0.2, at: [0, 1, 0], texture: '@accent' }] });
  e.run('model_create', { name: 'pf_scene', style: 'smooth', project: 'pf', scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'pf_box', name: 'a', at: [2, 0, 0] }] });
  check('pf_scene', { atlas: true }, 'project palette atlas');
});

test('F1 review: the draw-call estimate in a scene that mixes atlas and textured (non-atlas) models equals the exported primitives and materials', () => {
  const e = engine(); kit(e);
  const M = (v) => v / 32;
  e.run('model_create', { name: 'ship', style: 'smooth', class: 'vehicle_small', unwrap: false, livery: 'navy', parts: [{ type: 'hull', id: 'pod', name: 'pod', length: M(200), at: [0, M(50), 0], plan: [[0, M(10)], [0.2, M(26)], [0.6, M(28)], [0.85, M(18)], [1, M(4)]], profile: [[0, M(30), M(14)], [0.25, M(48), 0], [0.6, M(52), 0], [0.9, M(30), M(10)], [1, M(20), M(16)]], section: 'soft_box', color: '@base' }] });
  // textured pieces (built-in kit textures, a glass pane, a painted colour): none of these can share the palette atlas
  e.run('model_create', { name: 'wall', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 4, h: 3, d: 0.3, texture: 'kit_concrete' }, { type: 'box', w: 1, h: 1, d: 0.1, at: [0, 1, 0.2], texture: 'kit_glass' }] });
  e.run('model_create', { name: 'sign', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1.5, h: 0.6, d: 0.1, texture: 'kit_hazard' }] });
  e.run('model_create', { name: 'mixed', ...SC({ parts: [{ type: 'model', model: 'ship', name: 's1', at: [0, 0, 0] }, { type: 'model', model: 'wall', name: 'w1', at: [8, 0, 0] }, { type: 'model', model: 'wall', name: 'w2', at: [8, 0, 6] }, { type: 'model', model: 'sign', name: 'g1', at: [-8, 0, 0] }, { type: 'model', model: 'crate', name: 'c1', at: [-8, 0, 6] }] }) });
  const counts = (g) => ({ primitives: g.json.meshes.reduce((s, m) => s + m.primitives.length, 0), materials: g.json.materials.length });
  for (const [extra, why] of [[{}, 'default'], [{ atlas: false }, 'atlas off'], [{ atlas: true }, 'atlas on']]) {
    const { r, g } = manifest(e, 'mixed', extra);
    const got = counts(g);
    assert.deepEqual({ instanced: r.draw_calls.instanced, merged: r.draw_calls.merged }, { instanced: got.primitives, merged: got.materials }, `${why}: export reply vs glb`);
  }
  const c = e.run('model_info', { name: 'mixed' });
  const exp = manifest(e, 'mixed', {});
  assert.deepEqual({ instanced: c.scene.draw_calls.instanced, merged: c.scene.draw_calls.merged }, { instanced: counts(exp.g).primitives, merged: counts(exp.g).materials }, 'info reply vs glb');
});
