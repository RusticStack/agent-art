// Y2: a model's set of references, each tied to a view: outlines, underlays, a first mass from silhouettes, the
// per-view compare sheet, proportions. Every reference here is synthetic: rendered from a neutral made-up model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { modelTris } from '../src/blueprintops.js';
import { modelDefs } from '../src/modelstore.js';
import { helpText } from '../src/docs.js';
import { rasterView, trisBounds, newImage, blit, subjectMask, maskOutline, mergeRefs, prepImage, REF_VIEWS } from '../src/model/refs.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y2-'));
const EVID = process.env.Y2_EVIDENCE || null; // set to a folder to keep the smoke sheets
const keep = (file, name) => { if (EVID) { fs.mkdirSync(EVID, { recursive: true }); fs.copyFileSync(file, path.join(EVID, name)); } };
// a made-up craft: a long body, a cross beam, two arms running back from the beam
const craft = (armLen = 2.8) => [
  { type: 'box', name: 'body', w: 1, h: 0.8, d: 6, at: [0, 0.2, 0] },
  { type: 'box', name: 'beam', w: 3.6, h: 0.2, d: 0.8, at: [0, 0.5, 0] },
  { type: 'box', name: 'arm_a', w: 0.5, h: 0.3, d: armLen, at: [1.55, 0.45, 0.4 - armLen / 2] },
  { type: 'box', name: 'arm_b', w: 0.5, h: 0.3, d: armLen, at: [-1.55, 0.45, 0.4 - armLen / 2] },
];
/** A picture of triangles from a view: clay on a plain backdrop, with a margin. */
function shot(T, view, W, bg = [226, 228, 232], margin = 0.12) {
  const b = trisBounds(T), V = REF_VIEWS[view], ax = (v) => { const i = v.findIndex((c) => c), k = 'xyz'[i]; return v[i] > 0 ? b[k] : [-b[k][1], -b[k][0]]; };
  const ur = ax(V.r), vr = ax(V.t), s = (ur[1] - ur[0]) / (W * (1 - 2 * margin)), H = Math.round((vr[1] - vr[0]) / s + W * 2 * margin);
  const fr = { s, u0: ur[0] - W * margin * s, v0: vr[1] + W * margin * s }, r = rasterView(T, view, fr, W, H);
  for (let q = 0; q < W * H; q++) if (!r.mask[q]) r.img.data.set([...bg, 255], q * 4);
  return r.img;
}
const save = (dir, name, img) => { const f = path.join(dir, name); fs.writeFileSync(f, encodePNG(img.width, img.height, img.data)); return f; };
/** An engine with the craft built and its three views written as pictures (top + side on ONE sheet, front alone). */
function setup(parts = craft()) {
  const dir = tmp(), e = new Engine({ home: dir });
  e.run('model_create', { name: 'craft', style: 'smooth', class: 'vehicle_small', unwrap: false, parts });
  const T = modelTris(e, 'craft'), top = shot(T, 'top', 420), side = shot(T, 'side', 420), front = shot(T, 'front', 300);
  const sheet = newImage(860, Math.max(top.height, side.height) + 20, [226, 228, 232]);
  blit(sheet, top, 0, 10); blit(sheet, side, 440, 10);
  const files = { sheet: save(dir, 'sheet.png', sheet), front: save(dir, 'front.png', front), crops: { top: [0, 0, 430, sheet.height], side: [440, 0, 420, sheet.height] } };
  return { dir, e, T, files };
}
const setRefs = (e, files, name = 'craft', extra = {}) => e.run('model_refs', { name, refs: { top: { image: files.sheet, view: 'top', crop: files.crops.top, ...(extra.top ?? {}) }, side: { image: files.sheet, view: 'side', crop: files.crops.side }, front: { image: files.front, view: 'front' } } });

test('refs: a set of references stored on the model, patched by id, listed and removed; one sheet split by crop', () => {
  const { e, files } = setup();
  const r = setRefs(e, files);
  assert.deepEqual(r.set, ['top', 'side', 'front']); assert.equal(r.count, 3);
  assert.ok(r.refs.every((x) => x.fit && /auto: subject/.test(x.fit)), JSON.stringify(r.refs));
  assert.deepEqual(modelDefs(e).get('craft').refs.side.crop, files.crops.side);
  // update {refs:{patch}} merges fields into a stored ref; null removes
  e.run('model_update', { name: 'craft', refs: { front: { note: 'nose on', kind: 'shape' }, side: null } });
  const d = modelDefs(e).get('craft');
  assert.equal(d.refs.front.note, 'nose on'); assert.equal(d.refs.front.view, 'front'); assert.equal(d.refs.side, undefined); assert.ok(d.refs.top);
  const l = e.run('model_refs', { name: 'craft' });
  assert.equal(l.count, 2); assert.match(l.missing_views, /side/);
  assert.deepEqual(e.run('model_refs', { name: 'craft', remove: ['front'] }).removed, ['front']);
  // errors say the fix
  assert.throws(() => e.run('model_refs', { name: 'craft', refs: { bad: { image: files.front, view: 'under' } } }), /view must be one of top, bottom, side/);
  assert.throws(() => e.run('model_refs', { name: 'craft', refs: { bad: { image: path.join(os.tmpdir(), 'nope.png'), view: 'top' } } }), /image not found/);
  assert.throws(() => mergeRefs(null, { a: { image: 'x.png', view: 'top', align: { a: [0, 0], b: [10, 0] } } }), /align needs length/);
});

test('refs: a perspective reference is a form camera of the same id (fit:"<ref id>" keeps working); form cameras list as refs', () => {
  const { e, files } = setup();
  const r = e.run('model_refs', { name: 'craft', refs: { hero: { image: files.front, cam: { pos: [6, 3, 8], look: [0, 0.5, 0], fov: 30 } } } });
  assert.ok(r.cameras.hero, JSON.stringify(r));
  assert.ok(modelDefs(e).get('craft').blueprint.form.cameras.hero.image);
  // the old route: a camera stored on the form shows up as a ref
  e.run('model_form', { name: 'craft', merge: { cameras: { ref: { image: files.front, pos: [0, 1, 9], look: [0, 0.5, 0], fov: 30 } } } });
  const l = e.run('model_refs', { name: 'craft' });
  assert.ok(l.refs.find((x) => x.id === 'ref' && x.cam === 'form camera'), JSON.stringify(l.refs));
  const c = e.run('model_compare', { name: 'craft', refs: ['hero', 'ref'], size: 200 });
  assert.equal(c.views.length, 2); assert.ok(c.views.every((v) => v.view === 'camera'));
});

test('outline: a silhouette with a hole from a plain, dark or coloured backdrop, in model metres, simplified', () => {
  const dir = tmp(), e = new Engine({ home: dir });
  // a made-up bracket: a slab with a window through it and a stub underneath, on a light studio gradient
  const W = 400, H = 240, img = newImage(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const g = 215 + Math.round((20 * y) / H), q = (y * W + x) * 4; img.data[q] = g; img.data[q + 1] = g; img.data[q + 2] = g + 4; }
  const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const q = (y * W + x) * 4, g = 215 + Math.round((20 * y) / H); img.data.set(c ?? [g, g, g + 4], q); } };
  rect(50, 60, 350, 140, [70, 74, 82]); rect(120, 140, 170, 200, [70, 74, 82]); rect(220, 80, 300, 120, null); rect(60, 98, 200, 101, [20, 20, 22]);
  const f = save(dir, 'bracket.png', img);
  e.run('model_refs', { name: 'bracket', refs: { side: { image: f, view: 'side', align: { length: 0.6 } } } });
  const r = e.run('model_refs', { name: 'bracket', outline: { id: 'side', edges: true } });
  assert.ok(r.points >= 8 && r.points <= 12, `an L-ish outline has 8 corners, got ${r.points}`);
  assert.equal(r.holes.length, 1); assert.equal(r.holes[0].length, 4);
  assert.ok(Math.abs(r.size_m[0] - 0.6) < 0.005 && Math.abs(r.size_m[1] - 0.28) < 0.005, JSON.stringify(r.size_m));
  assert.match(r.fit, /subject span left to right = 0.6 m/);
  // the hole in metres: 80 px wide at 0.2 cm per px
  const hu = r.holes[0].map((p) => p[0]); assert.ok(Math.abs(Math.max(...hu) - Math.min(...hu) - 0.16) < 0.005);
  assert.ok(r.edges.length >= 1 && r.edges[0].id === 'e1' && r.edges[0].length_m > 0.2, JSON.stringify(r.edges));
  assert.ok(fs.existsSync(r.check)); keep(r.check, 'outline-check.png');
  const chk = decodePNG(fs.readFileSync(r.check)); assert.equal(chk.width, W);
  // holes:false keeps the window filled; a dark backdrop and a named colour work too
  assert.equal(e.run('model_refs', { name: 'bracket', outline: { id: 'side', holes: false } }).holes, undefined);
  const dark = newImage(200, 120, [12, 13, 16]); for (let y = 40; y < 80; y++) for (let x = 30; x < 170; x++) dark.data.set([150, 155, 160], (y * 200 + x) * 4);
  for (const bg of ['dark', 'auto', '#0c0d10']) { const sm = subjectMask(dark, { bg }); assert.deepEqual(sm.box, [30, 40, 170, 80], bg); assert.equal(maskOutline(sm.mask, 200, 120).outer.length, 4); }
  // crop, turn and flip carry a marked pixel with them
  const p = prepImage(dark, { crop: [20, 30, 160, 60], rotate: 90, flip: 'u' });
  assert.deepEqual([p.img.width, p.img.height], [60, 160]);
  // an outline needs metres: no model and no align is an error that says the fix
  e.run('model_refs', { name: 'loose', refs: { top: { image: f, view: 'top' } } });
  assert.throws(() => e.run('model_refs', { name: 'loose', outline: { id: 'top' } }), /align:\{length/);
});

test('outline_from: a blueprint path takes its points from a reference in one field', () => {
  const dir = tmp(), e = new Engine({ home: dir }), img = newImage(300, 160, [240, 240, 240]);
  for (let y = 50; y < 110; y++) for (let x = 40; x < 260 - (y - 50); x++) img.data.set([60, 64, 70], (y * 300 + x) * 4);
  const f = save(dir, 'wedge.png', img);
  e.run('model_refs', { name: 'wedge', refs: { side: { image: f, view: 'side', align: { length: 2.2 } } } });
  const r = e.run('model_blueprint', { name: 'wedge', blueprint: { units: 'm', views: { side: { paths: [{ id: 'body', outline_from: 'side', depth: [-0.2, 0.2] }] }, top: { paths: [{ id: 'body', pts: [[-1.1, -0.2], [1.1, -0.2], [1.1, 0.2], [-1.1, 0.2]], depth: [0, 0.6] }] } } }, sheet: true });
  assert.equal(r.outline_from[0].ref, 'side'); assert.equal(r.outline_from[0].points, 4);
  const pts = modelDefs(e).get('wedge').blueprint.views.side.paths[0].pts;
  assert.equal(pts.length, 4);
  const us = pts.map((p) => p[0]); assert.ok(Math.abs(Math.max(...us) - Math.min(...us) - 2.2) < 0.02);
  assert.equal(modelDefs(e).get('wedge').blueprint.views.side.paths[0].outline_from, undefined);
  // the sheet shows the side reference under the side drawing and says so
  assert.deepEqual(r.refs_used, ['side']);
  assert.equal(r.sheet.find((s) => s.view === 'side').underlay.ref, 'side');
  const plain = e.run('model_blueprint', { name: 'wedge', sheet: true, refs: false });
  assert.equal(plain.refs_used, undefined);
  assert.ok(!Buffer.from(plain.image).equals(Buffer.from(r.image)), 'the underlay changes the sheet');
  if (EVID) { fs.mkdirSync(EVID, { recursive: true }); fs.writeFileSync(path.join(EVID, 'sheet-underlay.png'), r.image); }
});

test('compare refs: one sheet, a row per reference, scores per view worst first with the fix', () => {
  const { e, files } = setup();
  setRefs(e, files);
  const same = e.run('model_compare', { name: 'craft', refs: 'all', size: 300 });
  assert.equal(same.views.length, 3);
  for (const v of same.views) assert.ok(v.iou >= 0.95, `${v.ref} ${v.iou}`);
  assert.ok(same.total_iou >= 0.95);
  assert.equal(same.sheet_px[0], 8 * 2 + 300 * 4 + 6 * 3); // Y6: a fourth column, the regions the model lacks
  assert.equal(e.run('model_compare', { name: 'craft', refs: 'all', size: 300, inner: false, history: false }).sheet_px[0], 8 * 2 + 300 * 3 + 6 * 2);
  // the arms cut short: the top view is the worst, the side and front still agree
  e.run('model_update', { name: 'craft', parts: craft(1.2) });
  const c = e.run('model_compare', { name: 'craft', refs: 'all', size: 300 });
  assert.equal(c.views[0].ref, 'top'); assert.ok(c.views[0].iou < 0.93, String(c.views[0].iou));
  assert.ok(c.views[0].iou < c.views[1].iou && c.views[1].iou <= c.views[2].iou, 'sorted worst first');
  assert.ok(c.views[0].mean_cm > 0 && c.views[0].worst_cm > 40, JSON.stringify(c.views[0]));
  assert.match(c.views[0].fix, /^top: fix (top|bottom) left \(z -[\d.]+\.\.-[\d.]+ m, x .*the reference has shape here that the model lacks/);
  assert.equal(c.fix_next[0], c.views[0].fix);
  assert.ok(fs.existsSync(c.sheet)); keep(c.sheet, 'compare-sheet.png');
  // a subset, and hide: the model without its beam
  const one = e.run('model_compare', { name: 'craft', refs: ['front'], hide: ['beam'], size: 200 });
  assert.equal(one.views.length, 1); assert.ok(one.views[0].iou < 0.9);
  // a reference facing the other way is called out
  e.run('model_update', { name: 'craft', parts: craft().map((p) => (p.name === 'body' ? { ...p, d: 5, at: [0, 0.2, 0.5] } : p)) });
  setRefs(e, files, 'craft', { top: { flip: 'u' } });
  assert.match(e.run('model_compare', { name: 'craft', refs: ['top'], size: 300 }).views[0].fix, /mirrored left-right would score/);
  // no refs, no parts: the error says what to do
  e.run('model_create', { name: 'bare', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 1, d: 1 }] });
  assert.throws(() => e.run('model_compare', { name: 'bare', refs: 'all' }), /has no refs\. Set them first/);
});

test('measure: proportions of each reference and of the model as fractions of the length, differences worst first', () => {
  const { e, files } = setup();
  setRefs(e, files);
  const ok = e.run('model_refs', { name: 'craft', measure: true });
  assert.equal(ok.differences.length, 0, JSON.stringify(ok.differences));
  assert.ok(Math.abs(ok.ratio.model.width - 0.6) < 0.02 && Math.abs(ok.ratio.model.height - 0.133) < 0.02, JSON.stringify(ok.ratio));
  assert.equal(ok.views.top.reference.branches.length, 1);
  // short arms and a fat body
  e.run('model_update', { name: 'craft', parts: craft(1.2).map((p) => (p.name === 'body' ? { ...p, h: 1.4 } : p)) });
  const m = e.run('model_refs', { name: 'craft', measure: true, limit: 60 });
  assert.ok(m.differences.length >= 3);
  for (let i = 1; i < m.differences.length; i++) assert.ok(Math.abs(m.differences[i - 1].diff) >= Math.abs(m.differences[i].diff));
  const br = m.differences.find((d) => d.ref === 'top' && d.what === 'branch span');
  assert.ok(br && br.diff < -0.2, JSON.stringify(br)); assert.match(br.say, /branches are too short or missing/);
  const tall = m.differences.find((d) => d.ref === 'side' && d.what === 'height : length');
  assert.ok(tall && tall.diff > 0.05); assert.match(tall.say, /too tall overall/);
});

test('build from refs: a closed first mass from the top, side and front silhouettes, split into branches, agreement stated', () => {
  const { e, files } = setup();
  // a new model that has only the references (the top one says the length in metres)
  setRefs(e, files, 'hull', { top: { align: { length: 6 } } });
  const r = e.run('model_refs', { name: 'hull', build: { top: 'top', side: 'side', front: 'front', split: 'branches' } });
  assert.deepEqual(r.masses.map((m) => m.id).sort(), ['arm_l', 'arm_r', 'fuselage']);
  assert.match(r.mirrored, /symmetric/);
  for (const m of r.form_masses) assert.equal(m.closed, true, JSON.stringify(m));
  assert.ok(r.agreement.top.iou >= 0.9 && r.agreement.side.iou >= 0.9, JSON.stringify(r.agreement));
  const b = trisBounds(modelTris(e, 'hull'));
  assert.ok(Math.abs(b.z[1] - b.z[0] - 6) < 0.1 && Math.abs(b.x[1] - b.x[0] - 3.6) < 0.15 && Math.abs(b.y[1] - b.y[0] - 0.8) < 0.1, JSON.stringify(b));
  assert.ok(Math.abs(b.x[0] + b.x[1]) < 0.05, 'centred on x 0');
  const c = e.run('model_compare', { name: 'hull', refs: 'all', size: 300 });
  assert.ok(c.total_iou >= 0.85, JSON.stringify(c.views.map((v) => [v.ref, v.iou])));
  keep(c.sheet, 'build-from-refs-compare.png');
  // one mass over the widest span without split; two views are enough
  const one = e.run('model_refs', { name: 'hull2', refs: modelDefs(e).get('hull').refs }) && e.run('model_refs', { name: 'hull2', build: { top: 'top', side: 'side' } });
  assert.equal(one.masses.length, 1); assert.match(one.masses[0].section, /default/);
  assert.match(r.masses[0].section, /front outline/);
  assert.throws(() => e.run('model_refs', { name: 'hull', build: { top: 'side', side: 'side' } }), /must be a top or bottom view ref/);
});

test('turntable refs: each angle beside its nearest reference; form overlay over any ref id', () => {
  const { e, files } = setup();
  setRefs(e, files);
  const t = e.run('model_refs', { name: 'craft', turntable: { n: 8, size: 128 } });
  assert.equal(t.cells, 9, 'eight angles and the top'); assert.deepEqual(t.refs_used.sort(), ['front', 'side', 'top']);
  assert.ok(fs.existsSync(t.refs_sheet)); keep(t.refs_sheet, 'turntable-refs.png');
  e.run('model_form', { name: 'craft', merge: { points: { a: [0, 1, 0], b: [0.3, 1, 0], c: [0, 1.3, 0], d: [0, 1, 0.3] }, masses: [{ id: 'fin', faces: [['a', 'b', 'c'], ['a', 'b', 'd'], ['a', 'c', 'd'], ['b', 'c', 'd']] }] } });
  const o = e.run('model_form', { name: 'craft', overlay: { ref: 'side', size: 400 } });
  assert.equal(o.overlay_ref.ref, 'side'); assert.ok(o.overlay_ref.iou > 0.8 && fs.existsSync(o.overlay)); keep(o.overlay, 'overlay-side.png');
});

test('help: the 3D route says to gather every view, set refs, block in from outlines and compare every round', () => {
  const txt = helpText({ topic: '3d' });
  assert.match(txt, /refs/); assert.match(txt, /every view/i);
  const st = helpText({ topic: '3d', section: 'refs' });
  for (const k of ['outline_from', 'compare {name, refs:"all"}', 'measure', 'build:{top', 'crop', 'align', 'model before the scene', 'turntable']) assert.ok(st.includes(k), `refs help names ${k}`);
});
