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
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';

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
  assert.throws(() => exportTo(e, 'gun'), /collides with the part "muzzle_device".*socket_prefix:true/);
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

test('sockets: a smooth socket whose name a part has falls back to socket_<name> for that socket alone, with a note; an explicit socket_prefix:false is an error that names the node', () => {
  const e = eng();
  const g = SMOOTH_GUN(); g.sockets = { ...g.sockets, barrel: { part: 'barrel', at: [0, 0.05, -0.82] } };
  e.run('model_create', g);
  const x = exportTo(e, 'sm');
  assert.deepEqual(x.r.sockets, ['muzzle', 'grip_r', 'socket_barrel'], 'only the socket that clashes is prefixed');
  assert.match(x.r.socket_note, /barrel is also the name of a part, so that socket is the node socket_barrel/);
  assert.ok(names(x.json).includes('barrel') && names(x.json).includes('socket_barrel') && names(x.json).includes('muzzle'));
  assert.equal(x.json.nodes.find((n) => n.name === 'socket_barrel').extras.socket, 'barrel');
  assert.deepEqual(JSON.parse(fs.readFileSync(x.r.meta, 'utf8')).rig.sockets.map((q) => q.name), ['muzzle', 'grip_r', 'socket_barrel']);
  assert.throws(() => exportTo(e, 'sm', { socket_prefix: false }), /socket "barrel" exported under its exact name collides with the part "barrel".*socket_prefix:true/);
  assert.ok(names(exportTo(e, 'sm', { socket_prefix: true }).json).includes('socket_barrel'));
  // a skinned smooth model follows the same rule (bones instead of parts)
  e.run('model_create', { name: 'sk', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'tube', path: [[0, 1, 0], [0, 0.7, 0], [0, 0.4, 0], [0, 0.05, 0]], r: 0.06, sides: 6, color: '#c84', segments: 3 }] });
  e.run('model_skeleton', { name: 'sk', skeleton: { template: 'chain', count: 3, from: [0, 1, 0], to: [0, 0.05, 0], sockets: { tip: { bone: 'chain_2', at: [0, 0.05, 0] } } } });
  e.run('model_skin', { name: 'sk', skin: { method: 'heat' } });
  const sk = exportTo(e, 'sk');
  assert.ok(names(sk.json).includes('tip') && !names(sk.json).includes('socket_tip'), names(sk.json).join());
  assert.equal(sk.json.nodes.find((n) => n.name === 'tip').extras.socket, 'tip');
  assert.ok(names(exportTo(e, 'sk', { socket_prefix: true }).json).includes('socket_tip'));
  e.run('model_skeleton', { name: 'sk', skeleton: { template: 'chain', count: 3, from: [0, 1, 0], to: [0, 0.05, 0], sockets: { chain_1: { bone: 'chain_2', at: [0, 0.05, 0] } } } });
  const fb = exportTo(e, 'sk');
  assert.ok(names(fb.json).includes('socket_chain_1'), names(fb.json).join());
  assert.match(fb.r.socket_note, /chain_1 is also the name of a bone, so that socket is the node socket_chain_1/);
  assert.throws(() => exportTo(e, 'sk', { socket_prefix: false }), /collides with the bone "chain_1".*socket_prefix:true/);
});

test('sockets: every art_fp kit model converted to smooth exports (a socket named like a part falls back instead of failing)', () => {
  const e = eng();
  e.run('fp_kit', {});
  const bad = [];
  let n = 0;
  for (const m of e.run('model_list', {}).models ?? []) {
    const name = typeof m === 'string' ? m : m.name;
    const def = e.run('model_info', { name });
    if (!def.rig?.sockets?.length) continue;
    n++;
    try { e.run('model_update', { name, style: 'smooth' }); exportTo(e, name); } catch (err) { bad.push(`${name}: ${String(err.message).split('\n')[0].slice(0, 120)}`); }
  }
  assert.ok(n >= 25, `${n} kit models with sockets`);
  assert.deepEqual(bad, []);
  // the rifle's "stock" socket: the part is called stock too
  const r = exportTo(e, 'rifle');
  assert.ok(r.r.sockets.includes('socket_stock'), r.r.sockets.join());
  assert.match(r.r.socket_note, /stock is also the name of a part, so that socket is the node socket_stock/);
});

test('sockets: same-named sockets (mirrored, repeated, layout instances) never block a smooth export; names are distinct and listed', () => {
  const e = eng();
  const S = { style: 'smooth', class: 'prop', unwrap: false };
  // a mirrored pair: +x is _l, -x is _r
  e.run('model_create', { name: 'wingpair', ...S, parts: [{ type: 'box', w: 2, h: 0.2, d: 0.5, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0.8, 0, 0.2], dir: [0, 0, 1], data: { socket: 'hp_wing' }, mirror: 'x' }] });
  for (const extra of [{}, { socket_prefix: false }, { profile: 'three' }]) {
    const x = exportTo(e, 'wingpair', extra);
    assert.deepEqual(x.r.sockets, ['hp_wing_l', 'hp_wing_r'], JSON.stringify(extra));
    assert.match(x.r.socket_note, /hp_wing is a mirrored pair: the nodes are hp_wing_l \(\+x\) and hp_wing_r \(-x\)/);
    const l = x.json.nodes.find((n) => n.name === 'hp_wing_l'), r = x.json.nodes.find((n) => n.name === 'hp_wing_r');
    assert.ok(l.translation[0] > 0 && r.translation[0] < 0, 'the +x copy is _l');
    // extras.socket is the node's own socket name (unique); socket_group keeps the shared key of the pair
    assert.equal(l.extras.socket, 'hp_wing_l');
    assert.equal(l.extras.socket_group, 'hp_wing');
  }
  // the old form: unchanged (two nodes of one name, as before)
  assert.deepEqual(names(exportTo(e, 'wingpair', { socket_prefix: true }).json).filter((n) => /hp_wing/.test(n)), ['socket_hp_wing', 'socket_hp_wing']);
  // an unnamed engine mirrored, and an engine on a hull with on_hull mirror
  e.run('model_create', { name: 'twin', ...S, parts: [{ type: 'box', w: 1, h: 0.5, d: 3, color: '#777' }, { type: 'engine', at: [1, 0, 0], r: 0.2, len: 0.6, mirror: 'x' }] });
  assert.deepEqual(exportTo(e, 'twin').r.sockets, ['engine1_plume_l', 'engine1_plume_r']);
  e.run('model_create', { name: 'ship', ...S, parts: [{ type: 'hull', id: 'hull', length: 10, width: 3, height: 1.5 }, { type: 'engine', on_hull: { hull: 'hull', t: 0.05, u: 0.2, mirror: true }, rotate: [-90, 0, 0], r: 0.5 }] });
  assert.deepEqual(exportTo(e, 'ship').r.sockets.slice().sort(), ['engine1_plume_l', 'engine1_plume_r']);
  // three repeated copies: _2, _3
  e.run('model_create', { name: 'three', ...S, parts: [{ type: 'box', w: 1, h: 0.2, d: 1, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0, 0, 0.2], dir: [0, 0, 1], data: { socket: 'hp' }, array: { count: 3, step: [0.3, 0, 0] } }] });
  const t = exportTo(e, 'three');
  assert.deepEqual(t.r.sockets, ['hp', 'hp_2', 'hp_3']);
  assert.match(t.r.socket_note, /hp has 3 copies: the nodes are hp, hp_2, hp_3/);
  // layout instances: the instance model's name leads
  e.run('model_create', { name: 'gun', ...S, parts: [{ type: 'box', name: 'body', w: 0.08, h: 0.2, d: 0.9, color: '#777' }], sockets: { muzzle: { part: 'body', at: [0, 0.05, -0.82], look: [0, 0, -1] } } });
  e.run('model_create', { name: 'pod', ...S, parts: [{ type: 'box', w: 0.2, h: 0.2, d: 0.2, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0, 0.1, 0.1], dir: [0, 0, 1], data: { socket: 'hp' } }] });
  e.run('model_create', { name: 'lay', ...S, parts: [{ type: 'model', model: 'gun', at: [0, 0, 0] }, { type: 'model', model: 'gun', at: [2, 0, 0] }, { type: 'model', model: 'pod', at: [0, 0, 3] }, { type: 'model', model: 'pod', at: [3, 0, 3] }] });
  const inst = exportTo(e, 'lay', { instances: true });
  assert.deepEqual(inst.r.sockets.slice().sort(), ['pod_2_hp', 'pod_3_hp']);
  const flat = exportTo(e, 'lay');
  assert.equal(new Set(flat.r.sockets).size, flat.r.sockets.length, flat.r.sockets.join());
  // the pixel style keeps its names untouched
  e.run('model_create', { name: 'pxpair', unwrap: false, parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [10, 0, 0], dir: [0, 0, 1], data: { socket: 'hp' }, mirror: 'x' }] });
  assert.deepEqual(names(exportTo(e, 'pxpair').json).filter((n) => /hp/.test(n)), ['socket_hp', 'socket_hp']);
});

test('sockets: a skinned smooth damage export names its sockets like the plain export', () => {
  const e = eng();
  e.run('model_create', { name: 'sk', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'tube', path: [[0, 1, 0], [0, 0.7, 0], [0, 0.4, 0], [0, 0.05, 0]], r: 0.06, sides: 6, color: '#c84', segments: 3 }] });
  e.run('model_skeleton', { name: 'sk', skeleton: { template: 'chain', count: 3, from: [0, 1, 0], to: [0, 0.05, 0], sockets: { tip: { bone: 'chain_2', at: [0, 0.05, 0] } } } });
  e.run('model_skin', { name: 'sk', skin: { method: 'heat' } });
  e.run('model_damage', { name: 'sk', kind: 'crate', seed: 3 });
  const dmgNames = (r) => names(gltf(r.file.replace(/.glb$/, '.damage.glb')));
  const plain = exportTo(e, 'sk');
  assert.ok(names(plain.json).includes('tip'));
  const dn = dmgNames(plain.r);
  assert.ok(dn.includes('tip') && !dn.includes('socket_tip'), dn.filter((n) => /tip/.test(n)).join());
  // socket_prefix:true gives the prefixed form in both
  const pre = exportTo(e, 'sk', { socket_prefix: true });
  assert.ok(names(pre.json).includes('socket_tip') && dmgNames(pre.r).includes('socket_tip'));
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
  // exact node name wins: a file with both "muzzle" and "socket_muzzle" gives each its own node
  const both = eng();
  both.run('model_create', { name: 'b', unwrap: false, parts: [{ type: 'box', name: 'body', w: 4, h: 4, d: 8, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0, 4, 8], dir: [0, 0, 1], data: { socket: 'muzzle' } }], sockets: { muzzle: { part: 'body', at: [0, 2, -5], exact: true } } });
  const bg = await load(exportTo(both, 'b').r.file);
  assert.equal(findSocket(bg.scene, 'muzzle')?.name, 'muzzle');
  assert.equal(findSocket(bg.scene, 'socket_muzzle')?.name, 'socket_muzzle');
  assert.equal(listSockets(bg.scene).length, 2);
  // a mesh called socket_sight is a part, not a socket
  const ps = eng();
  ps.run('model_create', { name: 'd', unwrap: false, parts: [{ type: 'box', name: 'socket_sight', w: 4, h: 4, d: 8, color: '#777' }, { type: 'box', name: 'body', w: 4, h: 4, d: 8, at: [0, 0, 10], color: '#777' }], sockets: { muzzle: { part: 'body', at: [0, 2, 12] } } });
  const dg = await load(exportTo(ps, 'd').r.file);
  assert.equal(findSocket(dg.scene, 'sight'), null);
  assert.equal(findSocket(dg.scene, 'socket_sight'), null);
  assert.deepEqual(listSockets(dg.scene).map((x) => x.name), ['muzzle']);
  // a smooth socket that fell back to socket_<name> (a part has its name) is still found by its bare name, and the part is not it
  const fb = eng();
  const g = SMOOTH_GUN(); g.sockets = { barrel: { part: 'barrel', at: [0, 0.05, -0.82] } };
  fb.run('model_create', g);
  const fg = await load(exportTo(fb, 'sm', { profile: 'three' }).r.file);
  assert.equal(fg.scene.getObjectByName('barrel')?.isMesh, true, 'the part');
  assert.equal(findSocket(fg.scene, 'barrel')?.name, 'socket_barrel');
  assert.equal(findSocket(fg.scene, 'socket_barrel')?.name, 'socket_barrel');
  // mirrored sockets keep their own names
  const mp = eng();
  mp.run('model_create', { name: 'wingpair', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'box', w: 2, h: 0.2, d: 0.5, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0.8, 0, 0.2], dir: [0, 0, 1], data: { socket: 'hp_wing' }, mirror: 'x' }] });
  const mg = await load(exportTo(mp, 'wingpair', { profile: 'three' }).r.file);
  assert.ok(findSocket(mg.scene, 'hp_wing_l').position.x > 0 && findSocket(mg.scene, 'hp_wing_r').position.x < 0);
  assert.deepEqual(listSockets(mg.scene).map((x) => x.name).sort(), ['hp_wing_l', 'hp_wing_r']);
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

const SUGGEST = (name, extra = {}) => ({ name, unwrap: { do: 'suggest', ...extra } });
const trialDirs = (home) => fs.readdirSync(home).filter((n) => n.startsWith('trial-'));

test('cohesion warning: export only warns and names the one call that runs the trial (nothing is tried in the export)', () => {
  const e = eng();
  e.run('model_create', JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'q1-crate.json'), 'utf8')));
  const t0 = Date.now();
  const { r } = exportTo(e, 'crate');
  assert.equal(Object.keys(r)[0], 'texture_warning', 'first line of the reply');
  assert.match(r.texture_warning, /^Texture seam on a visible face \(\d+ edges?: .*cohesion score \d+\/100\)\. Fix: art_model unwrap \{name:"crate", unwrap:\{do:"suggest"\}\} \(tries the re-unwraps that keep the atlas on a copy, within 8 s, and names the call that clears the seam\)\. Then export again\.$/);
  assert.deepEqual(trialDirs(e.home), [], 'no trial folder: the export tried nothing');
  assert.ok(Date.now() - t0 < 8000, `export took ${Date.now() - t0} ms`);
});

test('cohesion suggest: the first fix keeps the atlas, was tried on a copy, and really raises the score', () => {
  const e = eng();
  e.run('model_create', JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'q1-crate.json'), 'utf8')));
  const home = e.home;
  e.flush();
  const atlasBefore = fs.readFileSync(path.join(home, 'canvases', 'crate_uv.json'), 'utf8');
  const before = exportTo(e, 'crate').r;
  // the trial copies live inside the Agent Art home (trial-*), never in the system temp directory
  const mk = fs.mkdtempSync, made = [];
  fs.mkdtempSync = (p, ...r) => { made.push(String(p)); return mk(p, ...r); };
  let s;
  try { s = e.run('model_unwrap', SUGGEST('crate')); } finally { fs.mkdtempSync = mk; }
  assert.ok(made.length >= 1 && made.every((p) => p.startsWith(path.join(home, 'trial-'))), made.join());
  const m = /^art_model unwrap \{name:"crate", unwrap:(\{.*?\})\} \(keeps the atlas; seam moved off the visible face: score (\d+) -> (\d+)\)$/.exec(s.suggest);
  assert.ok(m, JSON.stringify(s));
  assert.doesNotMatch(s.suggest, /unwrap:false/, 'the atlas-dropping call is not offered when an atlas-keeping one works');
  assert.equal(Number(m[2]), before.cohesion.score);
  assert.ok(Number(m[3]) > Number(m[2]));
  assert.equal(typeof s.seconds, 'number', 'the time spent is stated');
  assert.equal(s.deadline_seconds, 8);
  assert.ok(s.tried.length >= 1);
  // the trial ran on a copy inside the Agent Art home: the real atlas is untouched and the copy is gone
  e.flush();
  assert.equal(fs.readFileSync(path.join(home, 'canvases', 'crate_uv.json'), 'utf8'), atlasBefore);
  assert.deepEqual(fs.readdirSync(path.join(home, 'canvases')), ['crate_uv.json']);
  assert.deepEqual(trialDirs(home), []);
  // deterministic: asking again gives the same answer
  assert.equal(e.run('model_unwrap', SUGGEST('crate')).suggest, s.suggest);
  // follow the call as printed: the atlas stays and the next export really scores what was promised
  e.run('model_unwrap', { name: 'crate', unwrap: JSON.parse(m[1]) });
  const next = exportTo(e, 'crate').r;
  assert.equal(next.texture_warning, undefined);
  assert.equal(next.cohesion?.score ?? 100, Number(m[3]));
  assert.ok(e.run('model_info', { name: 'crate' }).unwrap?.canvas === 'crate_uv', 'still unwrapped');
});

test('cohesion suggest: a hard deadline cuts the candidates, says which were not tried and why, and names no other fix', () => {
  const e = eng();
  e.run('model_create', JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'q1-crate.json'), 'utf8')));
  const t0 = Date.now();
  const s = e.run('model_unwrap', SUGGEST('crate', { seconds: 1 }));
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms for a 1 s deadline`);
  assert.equal(s.deadline_seconds, 1);
  assert.ok(s.seconds < 4, String(s.seconds));
  if (s.not_tried) {
    assert.equal(s.suggest, null, 'a cut run does not print a different fix');
    assert.match(s.note, /not tried \(see not_tried\); run again with a longer deadline: unwrap:\{do:"suggest", seconds:\d+\}/);
    assert.ok(s.not_tried.every((x) => /deadline/.test(x)), s.not_tried.join('; '));
  }
  assert.deepEqual(trialDirs(e.home), [], 'the trial copy is removed even when the deadline cuts a candidate');
  assert.equal(e.run('model_info', { name: 'crate' }).unwrap?.canvas, 'crate_uv');
});

test('cohesion suggest: stale trial folders older than an hour are swept, fresh ones stay', () => {
  const e = eng();
  e.run('model_create', JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'q1-crate.json'), 'utf8')));
  const old = path.join(e.home, 'trial-old'), fresh = path.join(e.home, 'trial-fresh');
  for (const d of [old, fresh]) fs.mkdirSync(d);
  const past = new Date(Date.now() - 2 * 3600e3);
  fs.utimesSync(old, past, past);
  e.run('model_unwrap', SUGGEST('crate', { seconds: 1 }));
  assert.ok(!fs.existsSync(old), 'the stale folder is swept');
  assert.ok(fs.existsSync(fresh), 'a folder under an hour old may belong to a run in progress');
});

test('cohesion suggest: a model with no seam, or no atlas, says so instead of trying', () => {
  const e = eng();
  e.run('model_create', { name: 'plain', parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#8a8a94' }] });
  const a = e.run('model_unwrap', SUGGEST('plain'));
  assert.equal(a.suggest, null);
  assert.match(a.note, /nothing to fix|no seam|covers textured/);
  e.run('model_create', KITBOX);
  const b = e.run('model_unwrap', SUGGEST('kitbox'));
  assert.match(b.suggest, /^art_model unwrap \{name:"kitbox"\}/);
  assert.match(b.note, /no current atlas/);
  assert.deepEqual(trialDirs(e.home), []);
});

test('cohesion suggest: a big model is not skipped; unwrap:false comes with what it drops, only after the atlas-keeping calls were tried', () => {
  const e = eng();
  e.run('model_create', RIFLE);
  const { r } = exportTo(e, 'rifle');
  assert.equal(Object.keys(r)[0], 'texture_warning');
  assert.match(r.texture_warning, /unwrap:\{do:"suggest"\}/);
  assert.doesNotMatch(r.texture_warning, /No re-unwrap clears this seam/, 'the export tried nothing, so it claims nothing');
  const s = e.run('model_unwrap', SUGGEST('rifle', { seconds: 30 }));
  assert.equal(s.not_tried, undefined, 'all candidates fit in 30 s');
  assert.equal(s.tried.length, 4, s.tried.join('; '));
  assert.match(s.suggest, /^art_model update \{name:"rifle", unwrap:false\} \(per-part textures, no seam on a visible face: score \d+ -> \d+\); it drops the atlas: contact shading, edge wear and painted detail are lost$/);
  assert.match(s.note, /^no re-unwrap that keeps the atlas clears this seam\. art_model update/);
  const [, after] = /score \d+ -> (\d+)/.exec(s.suggest);
  // follow the call: the next export really scores higher (and the seam warning is gone)
  e.run('model_update', { name: 'rifle', unwrap: false });
  const next = exportTo(e, 'rifle').r;
  assert.equal(next.texture_warning, undefined);
  assert.ok(next.cohesion === undefined || next.cohesion.score === Number(after), 'the score the warning promised (no block = the check passes)');
  assert.ok((next.cohesion?.score ?? 100) > r.cohesion.score);
  assert.deepEqual(trialDirs(e.home), []);
});

test('cohesion suggest: over 4000 triangles the export does not claim "no re-unwrap clears this seam" (nothing was tried); suggest says what it skipped and why', () => {
  const e = eng();
  e.run('model_create', { ...RIFLE, name: 'bigrifle', parts: RIFLE.parts.map((p) => (p.type === 'cylinder' ? { ...p, segments: 300 } : p)) });
  assert.ok(e.run('model_info', { name: 'bigrifle' }).triangles > 4000, 'over the old 4000 triangle gate');
  const { r } = exportTo(e, 'bigrifle');
  assert.equal(Object.keys(r)[0], 'texture_warning');
  assert.match(r.texture_warning, /Fix: art_model unwrap \{name:"bigrifle", unwrap:\{do:"suggest"\}\}/);
  assert.doesNotMatch(r.texture_warning, /No re-unwrap clears this seam|unwrap:false/, 'the export tried nothing, so it claims nothing');
  // (F2: a virtual clock, 400 ms per reading, so the 2 s deadline is reached after a fixed number of readings, whatever the machine's speed)
  let ticks = 0;
  e.clock = () => 1e9 + 400 * ticks++;
  const s = e.run('model_unwrap', { name: 'bigrifle', unwrap: { do: 'suggest', seconds: 2 } });
  assert.ok(ticks > 5 && ticks < 5000, `the deadline was read ${ticks} times`);
  assert.ok(Array.isArray(s.not_tried) && s.not_tried.length > 0, JSON.stringify(s));
  assert.ok(s.not_tried.every((x) => /deadline/.test(x)), s.not_tried.join('; '));
  assert.equal(s.suggest, null, 'no fix is named for the candidates that were not tried');
  assert.match(s.note, /candidates were not tried \(see not_tried\); run again with a longer deadline: unwrap:\{do:"suggest", seconds:30\}/);
  assert.equal(s.deadline_seconds, 2);
  assert.deepEqual(trialDirs(e.home), []);
  // the same model with room to work: every candidate runs, or the rest is listed; the real atlas is untouched either way
  const before = JSON.stringify(e.run('model_info', { name: 'bigrifle' }).unwrap);
  e.clock = () => 1e9; // (time stands still: nothing is ever late)
  const t = e.run('model_unwrap', { name: 'bigrifle', unwrap: { do: 'suggest', seconds: 40 } });
  assert.ok(t.tried.length >= 3, JSON.stringify(t));
  assert.equal(JSON.stringify(e.run('model_info', { name: 'bigrifle' }).unwrap), before);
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

test('wording: walk_check units in smooth, parts named in the seam warning, socket names listed by create and info', () => {
  const e = eng();
  // smooth: marker data is metres (F1), and the hint says so
  e.run('model_create', { name: 'bare', style: 'smooth', class: 'interior', unwrap: false, parts: [{ type: 'box', w: 4, h: 0.1, d: 6, color: '#777' }] });
  const need = e.run('model_walk_check', { name: 'bare' }).no_walkable_area[0].need;
  assert.match(need, /data:\{w:<metres across>, d:<metres deep>\}/);
  assert.match(need, /Marker data is in metres in the smooth style: a 3 m x 5 m floor is w:3, d:5/);
  assert.doesNotMatch(need, /<px/);
  // and that is what the marker really takes: w:3, d:5 is a 3 m x 5 m floor
  e.run('model_create', { name: 'deck', style: 'smooth', class: 'interior', unwrap: false, parts: [{ type: 'box', w: 4, h: 0.1, d: 6, color: '#777' }, { type: 'marker', kind: 'walk', at: [0, 0.05, 0], dir: [0, 0, 1], data: { w: 3, d: 5 } }] });
  assert.deepEqual(e.run('model_walk_check', { name: 'deck' }).areas[0].size_m, [3, 5]);
  assert.match(e.run('model_walk_check', { name: 'bare' }).no_walkable_area[0].need, /^a walk marker/);
  // pixel: unchanged
  e.run('model_create', { name: 'pbare', unwrap: false, parts: [{ type: 'box', w: 40, h: 4, d: 60, color: '#777' }] });
  assert.match(e.run('model_walk_check', { name: 'pbare' }).no_walkable_area[0].need, /data:\{w:<px across>, d:<px deep>\}\} = a flat rectangle/);
  // the seam warning names unnamed parts by type and index, never a bare index
  e.run('model_create', { name: 'anon', unwrap: false, parts: KITBOX.parts.map(({ name, ...p }) => p) });
  const w = exportTo(e, 'anon').r.texture_warning;
  assert.match(w, /^Texture seam on a visible face \(\d+ edges?: (box|cylinder) #\d+(, (box|cylinder) #\d+)*;/, w);
  assert.equal(exportTo(e, 'anon').r.cohesion.issues.some((x) => /parts? \d+\b/.test(x)), false);
  const e2 = eng(); e2.run('model_create', KITBOX);
  const named = exportTo(e2, 'kitbox').r.texture_warning;
  assert.match(named, /edges?: (body|tank|pipe|hatch)/, named);
  // create and info list the socket names a smooth export will write (the clash with a part and mirrored pairs included)
  const g = SMOOTH_GUN(); g.sockets = { ...g.sockets, barrel: { part: 'barrel', at: [0, 0.05, -0.82] } };
  const c = e.run('model_create', g);
  assert.deepEqual(c.export_sockets, ['muzzle', 'grip_r', 'socket_barrel']);
  assert.match(c.export_sockets_note, /barrel is also the name of a part, so that socket is the node socket_barrel/);
  assert.deepEqual(e.run('model_info', { name: 'sm' }).export_sockets, c.export_sockets);
  assert.deepEqual(exportTo(e, 'sm').r.sockets, c.export_sockets, 'the export writes what create said');
  const m = e.run('model_create', { name: 'wingpair', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'box', w: 2, h: 0.2, d: 0.5, color: '#777' }, { type: 'marker', kind: 'hardpoint', at: [0.8, 0, 0.2], dir: [0, 0, 1], data: { socket: 'hp_wing' }, mirror: 'x' }] });
  assert.deepEqual(m.export_sockets, ['hp_wing_l', 'hp_wing_r']);
  assert.deepEqual(exportTo(e, 'wingpair').r.sockets, m.export_sockets);
  // pixel models get no such list (their names are the old ones, and the export reply has them)
  assert.equal(e.run('model_info', { name: 'pbare' }).export_sockets, undefined);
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
  // the note names only what the template has: wings are a fighter part (the hauler and the capital ring have none)
  assert.match(c.template_note, /changing layout, wings, proportions and livery/);
  for (const t of ['hauler', 'capital_ring']) {
    const r = e.run('model_create', { name: `t_${t}`, template: t, seed: 7 });
    assert.match(r.template_note, /changing layout, proportions and livery/);
    assert.doesNotMatch(r.template_note, /wings/);
    assert.doesNotMatch(e.run('model_info', { name: `t_${t}` }).notes ?? '', /wings, proportions/);
  }
  // every example in the help runs
  e.run('model_create', { name: 'h', template: 'fighter', length: 320, width: 110, height: 44 });
  e.run('model_update', { name: 'h', set: { hull: { plan: [[0, 16], [0.2, 30], [0.5, 36], [0.75, 22], [1, 3]] } } });
  e.run('model_update', { name: 'h', set: { wings: { span: 60, root: 70, tip: 22, sweep: 40, thick: 7, dihedral: 3 } } });
  assert.ok(help.includes('at:[96,46,-30]') && help.includes('remove:["hp_l","hp_r"]'), 'the help example: wing outboard of the fuselage, stock hardpoints removed');
  e.run('model_update', { name: 'h', set: { wings: { span: 2, root: 2, tip: 1, thick: 1 } }, remove: ['hp_l', 'hp_r'], add: [{ type: 'hull', name: 'wing', length: 84, at: [96, 46, -30], plan: [[0, 6], [1, 2]], profile: [[0, 30, -40], [1, -24, -40]], interp: 'linear', section: 'diamond', rings: 3, segments: 8, rotate: [90, 0, 90], mirror: 'x' }] });
  const w = e.run('model_info', { name: 'h' });
  assert.ok(w.bounds_px.min[0] < -130 && w.bounds_px.max[0] > 130, `the added wing spans both sides, outside the fuselage: ${w.bounds_px.min[0]} .. ${w.bounds_px.max[0]}`);
  assert.ok(!w.parts.some((p) => p.type === 'hardpoint'), 'no hardpoint is left floating where the stock wing was');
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
  // the mirrored marker sockets: extras.socket is each node's own final name, so a lookup finds one node
  const gs = exportTo(e, 'm', { socket_prefix: false }).json.nodes.filter((n) => n.extras?.socket);
  assert.ok(gs.length >= 2 && gs.every((n) => n.extras.socket === n.name), JSON.stringify(gs.map((n) => [n.name, n.extras.socket])));
  // a named assembly is a rig node: the mirrored side is a second assembly with its own name (it built before, ignoring mirror)
  const named = e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', name: 'eng', at: [30, 0, 0], r: 6, len: 20, mirror: 'x' }] });
  assert.match(named.style_notes.join(' '), /part 1 \(engine "eng"\): mirror x builds a second engine "eng_r" at the mirrored position/);
  const nb = e.run('model_info', { name: 'm' }).bounds_px;
  assert.ok(nb.min[0] < -30 && Math.abs(nb.min[0] + nb.max[0]) < 1e-6, `both sides ${nb.min[0]} .. ${nb.max[0]}`);
  const x = exportTo(e, 'm', { socket_prefix: false });
  assert.deepEqual(x.r.sockets.slice().sort(), ['eng_plume', 'eng_r_plume'], 'one plume socket per side, distinct names');
  assert.equal(x.r.socket_note, undefined);
  // the copy goes to the other side: a left engine gets "_l"
  e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', name: 'eng', at: [-30, 0, 0], r: 6, len: 20, mirror: 'x' }] });
  assert.ok(e.run('model_info', { name: 'm' }).parts_def.length === 2);
  assert.deepEqual(exportTo(e, 'm', { socket_prefix: false }).r.sockets.slice().sort(), ['eng_l_plume', 'eng_plume']);
  // a name that is taken keeps working: the copy gets a free one
  e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'box', name: 'eng_r', w: 2, h: 2, d: 2, at: [0, 20, 0], color: '#777' }, { type: 'engine', name: 'eng', at: [30, 0, 0], r: 6, len: 20, mirror: 'x' }] });
  assert.ok(exportTo(e, 'm', { socket_prefix: false }).r.sockets.includes('eng_r2_plume'));
  // mirror:true (an old definition: it was ignored) is read as "x" with a note; a named assembly on the plane gets no copy
  const t = e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', at: [30, 0, 0], r: 6, len: 20, mirror: true }] });
  assert.match(t.style_notes.join(' '), /mirror:true is read as mirror:"x"/);
  assert.ok(e.run('model_info', { name: 'm' }).bounds_px.min[0] < -30);
  const c = e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', name: 'mid', at: [0, 0, 20], r: 6, len: 20, mirror: 'x' }] });
  assert.match(c.style_notes.join(' '), /mirror x has no copy: the assembly sits on the mirror plane/);
  // an invalid value is an error that names the valid values and the part
  assert.throws(() => e.run('model_create', { ...base, overwrite: true, parts: [...base.parts, { type: 'engine', name: 'eng', at: [30, 0, 0], r: 6, len: 20, mirror: 'left' }] }),
    /part 1 \(engine "eng"\): mirror must be "x", "y", "z" or a list of them.*got "left"/);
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
  // with the sweep winding fix of P1.4: the level tube is still closed, manifold and consistently wound
  const mesh = buildModel({ name: 't', parts: [{ type: 'tube', path: path3, profile: ribbon, color: '#999' }] }, { tex: texResolver(e), getModel: () => { throw new Error('no'); } }).mesh;
  const ms = manifoldStats(mesh);
  assert.deepEqual([ms.open, ms.nonManifold, ms.flipped], [0, 0, 0], JSON.stringify(ms));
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
