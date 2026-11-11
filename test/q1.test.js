// Q1 quick fixes from the baseline benchmark and the SV / SE spikes: exact socket names, walk_check with no
// walkable area, the texture-cohesion warning with a call that works, honest ship template text, mirror on
// assemblies, budget size of layouts, profile tubes that start straight up, the free-camera help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Engine } from '../src/engine.js';
import { helpText } from '../src/docs.js';
import { classCtx } from '../src/fpops.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-q1-'));
const eng = () => new Engine({ home: tmp() });
const gltf = (file) => { const glb = fs.readFileSync(file); return JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))); };
const exportTo = (e, name, extra = {}) => { const r = e.run('model_export', { name, path: path.join(tmp(), `${name}.glb`), ...extra }); return { r, json: gltf(r.file) }; };
const names = (json) => json.nodes.map((n) => n.name);

const GUN = () => ({ name: 'gun', scale: 100, grid: 1, origin: 'auto', parts: [{ type: 'box', name: 'receiver', w: 5, h: 8, d: 30, color: '#3a4048' }, { type: 'box', name: 'muzzle_device', w: 3, h: 3, d: 8, at: [0, 3, -34], color: '#15181c' }], sockets: { muzzle: { part: 'muzzle_device', at: [0, 5, -40], look: [0, 0, -1] } } });

// ---------- 1. sockets under their exact name ----------
test('sockets: a subject can get a node called exactly "muzzle" (exact:true on the socket, or export socket_prefix:false)', () => {
  const e = eng();
  e.run('model_create', { ...GUN(), unwrap: false });
  // default: unchanged (older exports, consumers and goldens use socket_<name>)
  const d = exportTo(e, 'gun');
  assert.ok(names(d.json).includes('socket_muzzle') && !names(d.json).includes('muzzle'));
  assert.deepEqual(d.r.sockets, ['socket_muzzle']);
  assert.match(d.r.socket_note, /socket_prefix:false/, 'the reply says how to get the exact name');
  // export option: every socket exact
  const x = exportTo(e, 'gun', { socket_prefix: false });
  assert.ok(names(x.json).includes('muzzle') && !names(x.json).includes('socket_muzzle'), names(x.json).join());
  assert.deepEqual(x.r.sockets, ['muzzle']);
  assert.equal(x.r.socket_note, undefined);
  const node = x.json.nodes.find((n) => n.name === 'muzzle');
  assert.equal(node.extras.socket, 'muzzle', 'extras.socket keeps the key for consumers');
  const meta = JSON.parse(fs.readFileSync(x.r.meta, 'utf8'));
  assert.deepEqual(meta.rig.sockets.map((s) => s.name), ['muzzle']);
  // on the socket
  const e2 = eng();
  const g = GUN(); g.sockets.muzzle.exact = true;
  e2.run('model_create', { ...g, unwrap: false });
  const y = exportTo(e2, 'gun');
  assert.ok(names(y.json).includes('muzzle') && !names(y.json).includes('socket_muzzle'));
  // socket_prefix:true forces the old form even when the socket asks for the exact one
  assert.ok(names(exportTo(e2, 'gun', { socket_prefix: true }).json).includes('socket_muzzle'));
  // the rig, previews and renders still see socket_muzzle internally (art_fp, anchors)
  assert.deepEqual(e2.run('model_info', { name: 'gun' }).rig.sockets.map((s) => s.name), ['socket_muzzle']);
});

test('sockets: an exact name that equals a part is refused with the fix; socket markers and static bakes follow the rule', () => {
  const e = eng();
  const g = GUN(); g.sockets = { muzzle_device: { part: 'muzzle_device', at: [0, 5, -40], exact: true } };
  e.run('model_create', { ...g, unwrap: false });
  assert.throws(() => exportTo(e, 'gun'), /collides with the node "muzzle_device".*socket_prefix:true/);
  assert.ok(names(exportTo(e, 'gun', { socket_prefix: true }).json).includes('socket_muzzle_device'));
  // a marker part with data.socket
  e.run('model_create', { name: 'mk', unwrap: false, parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0, 4, 8], dir: [0, 0, 1], data: { socket: 'hp_left' } }, { type: 'marker', kind: 'hardpoint', at: [0, 4, -8], dir: [0, 0, -1], data: { socket: 'hp_right', exact: true } }] });
  const m = names(exportTo(e, 'mk').json);
  assert.ok(m.includes('socket_hp_left') && m.includes('hp_right') && !m.includes('socket_hp_right'), m.join());
  const m2 = names(exportTo(e, 'mk', { socket_prefix: false }).json);
  assert.ok(m2.includes('hp_left') && m2.includes('hp_right'));
  // a static bake keeps a socket's exact flag
  const e3 = eng();
  const s = GUN(); s.sockets.muzzle.exact = true;
  e3.run('model_create', { ...s, unwrap: false });
  assert.ok(names(exportTo(e3, 'gun', { static: true }).json).includes('muzzle'));
  const e4 = eng();
  e4.run('model_create', { ...GUN(), unwrap: false });
  assert.ok(names(exportTo(e4, 'gun', { static: true }).json).includes('socket_muzzle'));
  assert.ok(names(exportTo(e4, 'gun', { static: true, socket_prefix: false }).json).includes('muzzle'));
});

// ---------- 1b. smooth models: exact socket names by default; every consumer resolves either form ----------
const SMOOTH_GUN = () => ({ name: 'sm', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'box', name: 'body', w: 0.08, h: 0.2, d: 0.9, color: '#777' }, { type: 'box', name: 'barrel', w: 0.04, h: 0.04, d: 0.4, at: [0, 0.05, -0.6], color: '#333' }], sockets: { muzzle: { part: 'barrel', at: [0, 0.05, -0.82], look: [0, 0, -1] }, grip_r: { part: 'body', at: [0, -0.1, 0.1], look: [0, 0, -1] } } });
const smoothEngine = () => { const e = eng(); e.run('model_create', SMOOTH_GUN()); return e; };
/** The glb with its textures removed (GLTFLoader needs a DOM for images): geometry, nodes and extras are what the loaders read. */
const untextured = (file) => {
  const buf = fs.readFileSync(file), jl = buf.readUInt32LE(12), json = JSON.parse(buf.toString('utf8', 20, 20 + jl)), bin = buf.subarray(28 + jl);
  for (const m of json.materials || []) if (m.pbrMetallicRoughness) delete m.pbrMetallicRoughness.baseColorTexture;
  delete json.textures; delete json.images; delete json.samplers;
  let js = Buffer.from(JSON.stringify(json)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const hd = Buffer.alloc(12); hd.writeUInt32LE(0x46546c67, 0); hd.writeUInt32LE(2, 4); hd.writeUInt32LE(28 + js.length + bin.length, 8);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(js.length, 0); c1.writeUInt32LE(0x4e4f534a, 4);
  const c2 = Buffer.alloc(8); c2.writeUInt32LE(bin.length, 0); c2.writeUInt32LE(0x004e4942, 4);
  const out = Buffer.concat([hd, c1, js, c2, Buffer.from(bin)]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
};

test('sockets: a smooth model (any profile) exports every socket under its exact name; the pixel style keeps socket_<name>', () => {
  const e = smoothEngine();
  for (const extra of [{}, { profile: 'three' }]) {
    const x = exportTo(e, 'sm', extra);
    assert.deepEqual(names(x.json).filter((n) => /muzzle|grip_r/.test(n)), ['muzzle', 'grip_r'], JSON.stringify(extra));
    assert.deepEqual(x.r.sockets, ['muzzle', 'grip_r']);
    assert.equal(x.r.socket_note, undefined, 'nothing to explain: the node is named as asked');
    assert.equal(x.json.nodes.find((n) => n.name === 'muzzle').extras.socket, 'muzzle');
    assert.ok(Math.abs(x.json.nodes.find((n) => n.name === 'muzzle').translation[2]) < 2, 'metres, not px');
    assert.deepEqual(JSON.parse(fs.readFileSync(x.r.meta, 'utf8')).rig.sockets.map((s) => s.name), ['muzzle', 'grip_r']);
  }
  // the old form stays one option away
  const p = exportTo(e, 'sm', { socket_prefix: true });
  assert.deepEqual(names(p.json).filter((n) => /muzzle|grip_r/.test(n)), ['socket_muzzle', 'socket_grip_r']);
  assert.deepEqual(p.r.sockets, ['socket_muzzle', 'socket_grip_r']);
  // static bake and socket markers follow the style too
  assert.ok(names(exportTo(e, 'sm', { static: true }).json).includes('muzzle'));
  e.run('model_create', { name: 'smk', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'box', w: 0.2, h: 0.2, d: 0.2, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0, 0.1, 0.1], dir: [0, 0, 1], data: { socket: 'hp_left' } }] });
  assert.ok(names(exportTo(e, 'smk').json).includes('hp_left'));
  assert.ok(names(exportTo(e, 'smk', { socket_prefix: true }).json).includes('socket_hp_left'));
  // the pixel style: unchanged default, and the reply leads with the one option that gives the exact name
  const px = eng();
  px.run('model_create', { ...GUN(), unwrap: false });
  const d = exportTo(px, 'gun');
  assert.ok(names(d.json).includes('socket_muzzle') && !names(d.json).includes('muzzle'));
  assert.match(d.r.socket_note, /^for socket nodes named exactly <name> export with socket_prefix:false/);
  assert.ok(names(exportTo(px, 'gun', { profile: 'three' }).json).includes('socket_muzzle'), 'the three profile in the pixel style keeps the prefix');
});

test('sockets: smooth default, a name that equals a part is refused with the fix; a skinned smooth model follows the rule', () => {
  const e = eng();
  const g = SMOOTH_GUN(); g.sockets = { barrel: { part: 'barrel', at: [0, 0.05, -0.82] } };
  e.run('model_create', g);
  assert.throws(() => exportTo(e, 'sm'), /socket "barrel" exported under its exact name collides with the node "barrel".*socket_prefix:true/);
  assert.ok(names(exportTo(e, 'sm', { socket_prefix: true }).json).includes('socket_barrel'));
  e.run('model_create', { name: 'sk', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'tube', path: [[0, 1, 0], [0, 0.7, 0], [0, 0.4, 0], [0, 0.05, 0]], r: 0.06, sides: 6, color: '#c84', segments: 3 }] });
  e.run('model_skeleton', { name: 'sk', skeleton: { template: 'chain', count: 3, from: [0, 1, 0], to: [0, 0.05, 0], sockets: { tip: { bone: 'chain_2', at: [0, 0.05, 0] } } } });
  e.run('model_skin', { name: 'sk', skin: { method: 'heat' } });
  const sk = exportTo(e, 'sk');
  assert.ok(names(sk.json).includes('tip') && !names(sk.json).includes('socket_tip'), names(sk.json).join());
  assert.equal(sk.json.nodes.find((n) => n.name === 'tip').extras.socket, 'tip');
  assert.ok(names(exportTo(e, 'sk', { socket_prefix: true }).json).includes('socket_tip'));
  e.run('model_skeleton', { name: 'sk', skeleton: { template: 'chain', count: 3, from: [0, 1, 0], to: [0, 0.05, 0], sockets: { chain_1: { bone: 'chain_2', at: [0, 0.05, 0] } } } });
  assert.throws(() => exportTo(e, 'sk'), /collides with the bone "chain_1".*socket_prefix:true/);
});

test('consumer packages/three: findSocket and listSockets resolve "muzzle" and "socket_muzzle" on a loaded smooth and pixel glb', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { findSocket, listSockets } = await import('../packages/three/src/sockets.js');
  const load = (file) => new Promise((res, rej) => new GLTFLoader().parse(untextured(file), '', res, rej));
  const e = smoothEngine();
  const smooth = await load(exportTo(e, 'sm', { profile: 'three' }).r.file);
  assert.equal(smooth.scene.getObjectByName('muzzle')?.userData.socket, 'muzzle', 'GLTFLoader keeps extras.socket');
  for (const asked of ['muzzle', 'socket_muzzle']) assert.equal(findSocket(smooth.scene, asked)?.name, 'muzzle', asked);
  assert.equal(findSocket(smooth.scene, 'nope'), null);
  assert.deepEqual(listSockets(smooth.scene).map((s) => s.name).sort(), ['grip_r', 'muzzle']);
  const prefixed = await load(exportTo(e, 'sm', { socket_prefix: true }).r.file);
  for (const asked of ['muzzle', 'socket_muzzle']) assert.equal(findSocket(prefixed.scene, asked)?.name, 'socket_muzzle', asked);
  const px = eng(); px.run('model_create', { ...GUN(), unwrap: false });
  const pixel = await load(exportTo(px, 'gun').r.file);
  assert.equal(findSocket(pixel.scene, 'muzzle')?.name, 'socket_muzzle');
  assert.deepEqual(listSockets(pixel.scene).map((s) => s.name), ['muzzle']);
});

test('consumer bench3d: the socket check finds the exact node "muzzle" of a smooth export (and the prefixed one)', async () => {
  const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const load = (f) => import(pathToFileURL(path.join(repo, 'scripts', 'bench3d', f)).href);
  const { readModel } = await load('glbread.mjs');
  const { geometryContext, evalRequirements } = await load('checks.mjs');
  const { loadBrief } = await load('common.mjs');
  const brief = loadBrief('rifle');
  const e = smoothEngine();
  const req = [{ id: 'muzzle', type: 'socket', names: ['muzzle'] }];
  for (const extra of [{}, { socket_prefix: true }]) {
    const model = readModel(fs.readFileSync(exportTo(e, 'sm', extra).r.file));
    const [r] = evalRequirements(req, geometryContext(model, brief));
    assert.equal(r.ok, true, `${JSON.stringify(extra)}: ${JSON.stringify(r.measured)}`);
    assert.deepEqual(r.measured.matched, ['muzzle']);
    assert.equal(r.near, false, 'an exact match, not a near miss');
  }
  const [miss] = evalRequirements([{ id: 'x', type: 'socket', names: ['sight'] }], geometryContext(readModel(fs.readFileSync(exportTo(e, 'sm').r.file)), brief));
  assert.equal(miss.ok, false);
});

test('consumers art_fp, anchors and the preview: a smooth model with a socket "muzzle" resolves it by either name', () => {
  const e = smoothEngine();
  // art_fp: the gun's sockets come from the rig (key "muzzle"), whatever the node is called in the glb
  const ctx = classCtx('rifle', 4, { engine: e, gun: 'sm', anglesOnly: true });
  const s = ctx.gunSockets(null);
  assert.ok(Array.isArray(s.muzzle) && s.muzzle.length === 3 && Array.isArray(s.grip_r), Object.keys(s).join());
  // anchors: render writes socket_<name> per frame; fx over.anchor takes "muzzle" or "socket_muzzle"
  const r = e.run('model_render', { name: 'sm', canvas: 'sm_r', size: [64, 64], frames: 1 });
  assert.deepEqual(r.anchors, ['socket_muzzle', 'socket_grip_r']);
  const base = e.docs.get('sm_r');
  assert.ok(Object.values(base.meta.anchors)[0][0].socket_muzzle, 'anchor stored per frame');
  const dir = tmp();
  const byPrefixed = e.run('fx_preview', { type: 'muzzle', variant: 'rifle', over: { canvas: 'sm_r', anchor: 'socket_muzzle' }, path: dir });
  const byExact = e.run('fx_preview', { type: 'muzzle', variant: 'rifle', over: { canvas: 'sm_r', anchor: 'muzzle' }, path: dir });
  assert.equal(byExact.ok ?? true, byPrefixed.ok ?? true);
  assert.throws(() => e.run('fx_preview', { type: 'muzzle', variant: 'rifle', over: { canvas: 'sm_r', anchor: 'nope' }, path: dir }), /no anchor "socket_nope"/);
  // the preview (raster path) of the smooth model works and does not depend on node names
  const p = e.run('model_preview', { name: 'sm' });
  assert.ok(p && typeof p === 'object');
  // internal names stay socket_<name> in the rig info
  assert.deepEqual(e.run('model_info', { name: 'sm' }).rig.sockets.map((x) => x.name), ['socket_muzzle', 'socket_grip_r']);
});

// ---------- 2. walk_check with nothing to walk on ----------
test('walk_check: no walkable area at all is a problem, and says what a walkable area needs', () => {
  const e = eng();
  e.run('model_create', { name: 'plaza', unwrap: false, parts: [{ type: 'box', w: 300, h: 4, d: 300, at: [0, -4, 0], color: '#888' }] });
  const w = e.run('model_walk_check', { name: 'plaza' });
  assert.equal(w.ok, false);
  assert.equal(w.problems, 1);
  assert.match(w.no_walkable_area[0].problem, /no walkable area/);
  assert.match(w.no_walkable_area[0].need, /kind:"walk"/);
  assert.match(w.no_walkable_area[0].need, /room/);
  assert.match(w.next, /fix the listed problems/);
  // a room has one: no problem
  e.run('model_create', { name: 'hall', unwrap: false, parts: [{ type: 'room', cells: [2, 2] }] });
  const h = e.run('model_walk_check', { name: 'hall' });
  assert.equal(h.no_walkable_area, undefined);
  assert.ok(h.counts.areas >= 1);
  // a plain walk marker works too
  e.run('model_create', { name: 'deck', unwrap: false, parts: [{ type: 'box', w: 96, h: 4, d: 96, at: [0, -4, 0], color: '#888' }, { type: 'marker', kind: 'walk', at: [0, 0, 0], dir: [0, 0, 1], data: { w: 96, d: 96 } }] });
  assert.equal(e.run('model_walk_check', { name: 'deck' }).no_walkable_area, undefined);
});

// ---------- 3. texture cohesion warning ----------
// 19-part rifle (a bench subject's build): one atlas, a ring seam on a visible face
const RIFLE = { name: 'rifle', scale: 64, grid: 32, origin: 'auto', parts: [
  { type: 'box', name: 'receiver', w: 7, h: 9, d: 20, at: [0, 0, -3], bevel: 1, texture: '#3b4048' }, { type: 'box', name: 'top_rail', w: 3, h: 1.5, d: 22, at: [0, 9, -2], parent: 'receiver', texture: '#23262b' },
  { type: 'box', name: 'side_plate', w: 0.6, h: 4, d: 9, at: [3.8, 3, -3], texture: '#d9772b' }, { type: 'box', name: 'handguard', w: 6, h: 7, d: 14, at: [0, 1.5, 14], bevel: 1, texture: '#2d3036' },
  { type: 'box', name: 'handguard_fin', w: 1, h: 3, d: 9, at: [3.5, 3.5, 14], texture: '#d9772b' }, { type: 'box', name: 'under_rail', w: 2, h: 1.2, d: 10, at: [0, 0.5, 14], texture: '#23262b' },
  { type: 'cylinder', name: 'barrel', r: 1.3, h: 18, segments: 10, rotate: [90, 0, 0], at: [0, 5, 10], texture: '#1d1f23' }, { type: 'cylinder', name: 'muzzle_brake', r: 2.3, h: 4.5, segments: 10, rotate: [90, 0, 0], at: [0, 5, 28], texture: '#4a4f58' },
  { type: 'box', name: 'gas_block', w: 3, h: 4, d: 3, at: [0, 3.2, 23.5], texture: '#4a4f58' }, { type: 'box', name: 'grip', w: 4, h: 11, d: 5, at: [0, -10, -8], rotate: [14, 0, 0], pivot: [0, 11, 0], texture: '#23262b' },
  { type: 'box', name: 'magazine', w: 4.5, h: 14, d: 7, at: [0, -13, 2], rotate: [-10, 0, 0], pivot: [0, 14, 0], texture: '#d9772b' }, { type: 'box', name: 'trigger_guard', w: 1, h: 1.5, d: 8, at: [0, -1, -4], texture: '#23262b' },
  { type: 'box', name: 'stock', w: 4.5, h: 10, d: 12, at: [0, -2, -18], taper: [1, 0.8], texture: '#2d3036' }, { type: 'box', name: 'buttpad', w: 5.5, h: 12, d: 2, at: [0, -3, -26], texture: '#d9772b' },
  { type: 'box', name: 'charging_handle', w: 2.5, h: 2, d: 3, at: [3.8, 6, -8], texture: '#4a4f58' }, { type: 'box', name: 'power_cell', w: 1.5, h: 5, d: 8, at: [-4, 2, -3], texture: '#2fd6e8' },
  { type: 'box', name: 'optic', w: 4.4, h: 4.4, d: 12, at: [0, 10.5, -3], bevel: 1, texture: '#23262b' }, { type: 'cylinder', name: 'optic_hood', parent: 'optic', r: 2.6, h: 4, segments: 10, rotate: [90, 0, 0], at: [0, 12.7, 3], texture: '#1d1f23' },
  { type: 'cylinder', name: 'lens', parent: 'optic', r: 2.2, h: 0.5, segments: 10, rotate: [90, 0, 0], at: [0, 12.7, 6.8], texture: '#43e0ff' },
] };
// kit-textured cylinders without an atlas (unwrap:false)
const KITBOX = { name: 'kitbox', unwrap: false, parts: [
  { type: 'box', name: 'body', w: 40, h: 20, d: 24, texture: 'kit_hull' }, { type: 'cylinder', name: 'tank', r: 7, h: 30, at: [0, 20, 0], texture: 'kit_hull_dark', segments: 12 },
  { type: 'cylinder', name: 'pipe', r: 3.3, h: 36, rotate: [0, 0, 90], at: [-18, 8, 14], texture: 'kit_metal', segments: 10 }, { type: 'box', name: 'hatch', w: 12, h: 3, d: 12, at: [0, 20, -14], texture: 'kit_metal_dark' },
] };

test('cohesion warning: the first fix keeps the atlas (a re-unwrap that moves the seam), tried on a copy and then really raises the score', () => {
  const e = eng();
  e.run('model_create', JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'q1-crate.json'), 'utf8')));
  const home = e.home;
  e.flush();
  const atlasBefore = fs.readFileSync(path.join(home, 'canvases', 'crate_uv.json'), 'utf8');
  const { r } = exportTo(e, 'crate');
  assert.equal(Object.keys(r)[0], 'texture_warning', 'first line of the reply');
  const m = /^Texture seam on a visible face \(\d+ edges?: .*cohesion score (\d+)\/100\)\. Fix: art_model unwrap \{name:"crate", unwrap:(\{.*?\})\} \(keeps the atlas; seam moved off the visible face: score (\d+) -> (\d+)\)\. Then export again\.$/.exec(r.texture_warning);
  assert.ok(m, r.texture_warning);
  assert.doesNotMatch(r.texture_warning, /unwrap:false/, 'the atlas-dropping call is not offered when an atlas-keeping one works');
  assert.equal(Number(m[1]), r.cohesion.score);
  assert.ok(Number(m[4]) > Number(m[1]));
  // the trial ran on a copy: the real atlas is untouched
  e.flush();
  assert.equal(fs.readFileSync(path.join(home, 'canvases', 'crate_uv.json'), 'utf8'), atlasBefore);
  assert.deepEqual(fs.readdirSync(path.join(home, 'canvases')), ['crate_uv.json']);
  // follow the call as printed: the atlas stays and the next export really scores what was promised
  e.run('model_unwrap', { name: 'crate', unwrap: JSON.parse(m[2]) });
  const next = exportTo(e, 'crate').r;
  assert.equal(next.texture_warning, undefined);
  assert.equal(next.cohesion?.score ?? 100, Number(m[4]));
  assert.ok(e.run('model_info', { name: 'crate' }).unwrap?.canvas === 'crate_uv', 'still unwrapped');
});

test('cohesion warning: when no re-unwrap helps, unwrap:false is named with one sentence on what it drops (atlas model)', () => {
  const e = eng();
  e.run('model_create', RIFLE);
  const { r } = exportTo(e, 'rifle');
  assert.equal(Object.keys(r)[0], 'texture_warning', 'first line of the reply');
  assert.match(r.texture_warning, /^Texture seam on a visible face \(\d+ edges?: .*cohesion score (\d+)\/100\)\. Fix: art_model update \{name:"rifle", unwrap:false\} \(per-part textures, no seam on a visible face: score \d+ -> \d+\)\. No re-unwrap clears this seam, and unwrap:false drops the atlas \(contact shading, edge wear, painted detail\)\. Then export again\.$/);
  const [, before, after] = /score (\d+)\/100.*?score \d+ -> (\d+)/s.exec(r.texture_warning);
  assert.equal(Number(before), r.cohesion.score);
  assert.ok(Number(after) > Number(before));
  assert.ok(r.cohesion.fix, 'the cohesion block stays');
  // follow the call: the next export really scores higher (and the seam warning is gone)
  e.run('model_update', { name: 'rifle', unwrap: false });
  const next = exportTo(e, 'rifle').r;
  assert.equal(next.texture_warning, undefined);
  assert.ok(next.cohesion === undefined || next.cohesion.score === Number(after), 'the score the warning promised (no block = the check passes)');
  assert.ok((next.cohesion?.score ?? 100) > r.cohesion.score);
});

test('cohesion warning: a model without an atlas is told to unwrap, and unwrap clears the seams', () => {
  const e = eng();
  e.run('model_create', KITBOX);
  const { r } = exportTo(e, 'kitbox');
  assert.equal(Object.keys(r)[0], 'texture_warning');
  assert.match(r.texture_warning, /Fix: art_model unwrap \{name:"kitbox"\}/);
  const s0 = r.cohesion.score;
  e.run('model_unwrap', { name: 'kitbox' });
  const next = exportTo(e, 'kitbox').r;
  assert.equal(next.texture_warning, undefined);
  assert.ok((next.cohesion?.score ?? 100) > s0, `${s0} -> ${next.cohesion?.score ?? 100}`);
});

test('cohesion warning: a template ship over the atlas limit is told to recreate it with flat colours, which scores higher', () => {
  const e = eng();
  e.run('model_create', { name: 'f', template: 'fighter', seed: 7, length: 288 });
  const { r } = exportTo(e, 'f');
  assert.equal(Object.keys(r)[0], 'texture_warning');
  assert.match(r.texture_warning, /Fix: art_model create \{name:"f", template:"fighter", seed:<same>, length:<same>, textures:"flat", overwrite:true\}/);
  e.run('model_create', { name: 'f', template: 'fighter', seed: 7, length: 288, textures: 'flat', overwrite: true });
  const next = exportTo(e, 'f').r;
  assert.equal(next.texture_warning, undefined, 'no seam on a visible face any more');
  assert.ok(next.cohesion.score > r.cohesion.score, `${r.cohesion.score} -> ${next.cohesion.score}`);
});

test('cohesion warning: a clean model has none', () => {
  const e = eng();
  e.run('model_create', { name: 'plain', parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#8a8a94' }] });
  const { r } = exportTo(e, 'plain');
  assert.equal(r.texture_warning, undefined);
  assert.equal(Object.keys(r)[0], 'file');
});

// ---------- 4. ship template honesty ----------
test('ship templates: the help and the create reply say stock outline, list what to change, and flag the budget', () => {
  const help = helpText({ topic: '3d', full: true });
  assert.ok(!/complete ORIGINAL ship/.test(help), 'no more "a complete ORIGINAL ship"');
  assert.match(help, /STOCK outline/);
  assert.match(help, /Every seed gives the same silhouette/);
  for (const k of ['Proportions', 'Layout', 'Wings', 'Livery', 'rotate:[90,0,90]', 'textures:"flat"']) assert.ok(help.includes(k), k);
  const e = eng();
  const c = e.run('model_create', { name: 'f', template: 'fighter', seed: 7, length: 288 });
  assert.match(c.template_note, /^Stock fighter outline: every seed gives the same silhouette\./);
  assert.match(c.template_note, /over the snub class budget of 6000 by \d+ \(\d+%\)/);
  assert.match(e.run('model_info', { name: 'f' }).notes, /stock outline: every seed gives the same silhouette/);
  // within budget: the note has no budget sentence
  const ok = e.run('model_create', { name: 'g', template: 'fighter', seed: 7, length: 700, rigged: false, gear: 'up' });
  assert.ok(!/over the/.test(ok.template_note ?? ''), ok.template_note);
  // every example in the help runs
  e.run('model_create', { name: 'h', template: 'fighter', length: 320, width: 110, height: 44 });
  e.run('model_update', { name: 'h', set: { hull: { plan: [[0, 16], [0.2, 30], [0.5, 36], [0.75, 22], [1, 3]] } } });
  e.run('model_update', { name: 'h', set: { wings: { span: 60, root: 70, tip: 22, sweep: 40, thick: 7, dihedral: 3 } } });
  e.run('model_update', { name: 'h', set: { wings: { span: 2, root: 2, tip: 1, thick: 1 } }, add: [{ type: 'hull', name: 'wing', length: 84, at: [22, 46, -30], plan: [[0, 6], [1, 2]], profile: [[0, 30, -40], [1, -24, -40]], interp: 'linear', section: 'diamond', rings: 3, segments: 8, rotate: [90, 0, 90], mirror: 'x' }] });
  const w = e.run('model_info', { name: 'h' });
  assert.ok(w.bounds_px.min[0] < -40 && w.bounds_px.max[0] > 40, 'the added wing spans both sides');
  e.run('model_create', { name: 'k', template: 'fighter', textures: 'flat' });
  e.run('model_livery', { name: 'k', primary: '#dcd8cc', secondary: '#5f6d7d', stripes: [{ t: [0.6, 0.64], color: '#e5622b' }] });
  // the template geometry is untouched: same seed and options, same parts as before this package
  const a = e.run('model_info', { name: 'f' }), b = e.run('model_create', { name: 'f2', template: 'fighter', seed: 7, length: 288 });
  assert.equal(b.triangles, a.triangles);
});

// ---------- 5. mirror on assemblies ----------
test('mirror on an assembly: copies on the other side, or a refusal that says what to do (never a silent no-op)', () => {
  const e = eng();
  const base = { name: 'm', unwrap: false, parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '#777' }] };
  e.run('model_create', { ...base, parts: [...base.parts, { type: 'engine', at: [30, 0, 0], r: 6, len: 20 }] });
  const one = e.run('model_info', { name: 'm' }).bounds_px;
  assert.ok(one.min[0] > -10, 'one engine on +x only');
  e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', at: [30, 0, 0], r: 6, len: 20, mirror: 'x' }] });
  const both = e.run('model_info', { name: 'm' });
  assert.ok(both.bounds_px.min[0] < -30 && Math.abs(both.bounds_px.min[0] + both.bounds_px.max[0]) < 1e-6, `symmetric ${both.bounds_px.min[0]} .. ${both.bounds_px.max[0]}`);
  // gun_pod and landing_gear too
  e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'landing_gear', at: [20, 0, 0], mirror: 'x' }, { type: 'gun_pod', at: [-30, 0, 0], mirror: 'x' }] });
  const gp = e.run('model_info', { name: 'm' }).bounds_px;
  assert.ok(gp.max[0] > 25 && gp.min[0] < -25);
  // a named assembly is a rig node: refused with the fix
  assert.throws(() => e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', name: 'eng_l', at: [30, 0, 0], r: 6, len: 20, mirror: 'x' }] }),
    /mirror on a named assembly.*second engine with its own name at the mirrored position \(at:\[-x, y, z\]\)/s);
});

// ---------- 6. small SE bugs ----------
test('budget: size_m of a layout covers its placed models', () => {
  const e = eng();
  e.run('model_create', { name: 'unit', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#777' }] });
  e.run('model_create', { name: 'lay', unwrap: false, parts: [{ type: 'model', model: 'unit', at: [0, 0, 0] }, { type: 'model', model: 'unit', at: [2048, 0, 0] }, { type: 'model', model: 'unit', at: [0, 320, 1024] }] });
  const b = e.run('model_budget', { name: 'lay' });
  assert.deepEqual(b.size_m, [65, 11, 33], `size_m ${b.size_m}`);
  // a plain model is unchanged
  assert.deepEqual(e.run('model_budget', { name: 'unit' }).size_m, [1, 1, 1]);
});

test('tube: a custom profile on a path that starts straight up is level after the first bend; round tubes and up:[..] are unchanged', () => {
  const e = eng();
  const ribbon = [[-6, -0.5], [6, -0.5], [6, 0.5], [-6, 0.5]];
  const path3 = [[0, 0, 0], [0, 20, 0], [20, 40, 0], [40, 40, 0]];
  const info = (parts) => { e.run('model_create', { name: 't', unwrap: false, overwrite: true, parts }); return e.run('model_info', { name: 't' }).bounds_px.size; };
  // the path bends in the x-y plane: a level ribbon is wide along z and thin along y at the end
  const level = info([{ type: 'tube', path: path3, profile: ribbon, color: '#999' }]);
  assert.ok(level[2] > 11, `ribbon wide along z (${level[2]})`);
  // up:[0,0,-1] is the old reference: the ribbon turns on its edge
  const old = info([{ type: 'tube', path: path3, profile: ribbon, up: [0, 0, -1], color: '#999' }]);
  assert.ok(old[2] < 2, `old reference (${old[2]})`);
  // a path that starts level is untouched
  const lvl = info([{ type: 'tube', path: [[0, 0, 0], [20, 0, 0], [40, 0, 20]], profile: ribbon, color: '#999' }]);
  assert.ok(lvl[1] < 2, 'level start: thin along y');
  // round tubes keep their reference (same vertices as the explicit old up)
  assert.deepEqual(info([{ type: 'tube', path: path3, r: 2, sides: 6, color: '#999' }]), info([{ type: 'tube', path: path3, r: 2, sides: 6, up: [0, 0, -1], color: '#999' }]));
});

test('3d help documents free cameras (pos, look, fov)', () => {
  const help = helpText({ topic: '3d', full: true });
  assert.match(help, /Free cameras/);
  assert.match(help, /views:\[\{pos:\[x,y,z\], look:\[x,y,z\], fov\?:60/);
  // and the call it documents works on a static model
  const e = eng();
  e.run('model_create', { name: 'room', unwrap: false, parts: [{ type: 'room', cells: [2, 2] }] });
  const p = e.run('model_preview', { name: 'room', views: [{ pos: [0, 54, -50], look: [0, 54, 50], fov: 70, label: 'door' }], size: 192 });
  assert.equal(p.views[0].view, 'door');
  assert.ok(p.views[0].pixels > 500);
});
