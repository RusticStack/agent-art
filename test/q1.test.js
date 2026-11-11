// Q1 quick fixes from the baseline benchmark and the SV / SE spikes: exact socket names, walk_check with no
// walkable area, the texture-cohesion warning with a call that works, honest ship template text, mirror on
// assemblies, budget size of layouts, profile tubes that start straight up, the free-camera help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { helpText } from '../src/docs.js';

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

test('sockets: exact:true works on a smooth model too (metres)', () => {
  const e = eng();
  e.run('model_create', { name: 'sm', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'box', name: 'body', w: 0.5, h: 0.2, d: 1.2, color: '#777' }], sockets: { muzzle: { part: 'body', at: [0, 0.1, -0.7], exact: true } } });
  const x = exportTo(e, 'sm');
  assert.ok(names(x.json).includes('muzzle') && !names(x.json).includes('socket_muzzle'));
  const t = x.json.nodes.find((n) => n.name === 'muzzle').translation;
  assert.ok(Math.abs(t[2]) < 2, `translation in metres, not px (${t})`);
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

test('cohesion warning: a seam on a visible face is the first key of the export reply, with a call that raises the score (atlas model)', () => {
  const e = eng();
  e.run('model_create', RIFLE);
  const { r } = exportTo(e, 'rifle');
  assert.equal(Object.keys(r)[0], 'texture_warning', 'first line of the reply');
  assert.match(r.texture_warning, /^Texture seam on a visible face \(\d+ edges?: .*cohesion score (\d+)\/100\)\. Fix: art_model update \{name:"rifle", unwrap:false\} \(.*score \d+ -> \d+/);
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
