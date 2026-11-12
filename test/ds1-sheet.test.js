// DS1 design sheets: free views (cameras, sections, details, rooms from inside), shaded concept paint and brushes on
// layers, construction versus concept (builders ignore paint; review and compare read it), output and patches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { runTool } from '../src/mcp.js';
import { modelDefs } from '../src/modelops.js';
import { renderSheet, reviewSheet, normSheet, layout, renderView, cameraOf, project, basisOf, formOf, checkSheet, PRESETS } from '../src/model/dsheet.js';
import { brushMask, maskOf, toneOf, Layer, paintInto, smudge, delaunay, compositeLayer } from '../src/model/dpaint.js';
import { patchBlueprint } from '../src/model/bppatch.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-ds1-')) });
const tool = async (args) => { const c = await runTool('art_model', args, (op, a) => E.run(op, a)); return { text: c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), image: c.find((x) => x.type === 'image') }; };
const sq = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const BODY = [[-1, 0], [0.8, 0], [1.2, 0.3], [0.6, 0.6], [-0.9, 0.5]];
const base = (sheet) => ({ units: 'm', views: { side: { paths: [{ id: 'body', pts: BODY, depth: 0.6 }] }, top: { paths: [{ id: 'body', pts: [[-1, -0.3], [1.2, -0.1], [1.2, 0.1], [-1, 0.3]], depth: [0, 0.6] }] } }, ...(sheet ? { sheet } : {}) });
const lum = (r, W, x, y) => { const o = (y * W + x) * 4; return 0.299 * r[o] + 0.587 * r[o + 1] + 0.114 * r[o + 2]; };

test('A cameras: presets match the blueprint view planes, yaw / pitch / roll, perspective, eye, room wall', () => {
  const ctx = { rooms: [], samples: [[-1, -1, -1], [1, 1, 1]] };
  const side = cameraOf('side', 'x', ctx), top = cameraOf('top', 'x', ctx), front = cameraOf('front', 'x', ctx);
  assert.deepEqual(project(side, [0.1, 0.2, 0.7]).slice(0, 2).map((v) => +v.toFixed(6)), [0.7, 0.2]); // side u = z, v = y
  assert.deepEqual(project(top, [0.1, 0.2, 0.7]).slice(0, 2).map((v) => +v.toFixed(6)), [0.7, 0.1]); // top u = z, v = x
  assert.deepEqual(project(front, [0.1, 0.2, 0.7]).slice(0, 2).map((v) => +v.toFixed(6)), [0.1, 0.2]);
  assert.equal(side.named, 'side'); assert.equal(cameraOf({ yaw: -35, pitch: 20 }, 'x', ctx).named, null);
  const [xc] = basisOf(0, 0, 90); assert.ok(Math.abs(xc[1] + 1) < 1e-9 || Math.abs(xc[1] - 1) < 1e-9); // roll turns the view
  const p = cameraOf({ yaw: 30, pitch: 10, persp: true, fov: 40 }, 'x', ctx);
  assert.ok(p.persp && p.eye.length === 3 && p.dist > 1);
  const near = project(p, [0, 0, 0]), far = project(p, p.eye.map((v, k) => v - p.zc[k] * p.dist * 3));
  assert.ok(near[3] && far[3] && near[2] > far[2]);
  assert.throws(() => cameraOf('diagonal', 'sheet.views.q', ctx), /not a preset/);
  const eye = cameraOf({ eye: [0, 1.2, 0], look: [0, 1.2, 4], fov: 70 }, 'x', ctx);
  assert.ok(eye.persp && project(eye, [0, 1.2, 3])[3] && !project(eye, [0, 1.2, -3])[3]); // behind the eye is not drawn
  const rooms = [{ id: 'pit', pts: [[0, 0], [3, 0], [3, 2], [0, 2]], floor: 0, h: 2.4, items: [] }];
  const wall = cameraOf({ room: 'pit', wall: 0 }, 'x', { rooms, samples: [] });
  assert.ok(wall.zc[2] > 0.99, 'wall 0 (z = 0) is seen from inside the room (+z)');
  assert.deepEqual(wall.frame0.map((v) => +v.toFixed(3)), [0, 0, 3, 2.4]);
});

test('A views: any number, shared scale for orthographic views, details, sections, cut, explode', () => {
  const bp = base({ views: { side: {}, top: {}, front: {}, q3: { cam: { yaw: -35, pitch: 25, persp: true } }, det: { detail: { of: 'side', box: [0.4, 0.2, 1, 0.6] } }, sec: { section: { axis: 'z', at: 0 } }, boom: { cam: 'side', explode: { body: [0, 0.5, 0] } } } });
  const S = normSheet(bp), L = layout(S);
  assert.equal(S.views.length, 7);
  const k = (id) => L.cells.find((c) => c.v.id === id).k;
  assert.equal(k('side'), k('top')); assert.equal(k('side'), k('front')); // one scale: a narrow front view is not blown up
  assert.ok(k('det') > k('side') * 2, 'a detail is a zoom');
  assert.deepEqual(L.cells.find((c) => c.v.id === 'sec').v.C.clip[0], [0, 0, 1]);
  const r = renderSheet(bp);
  assert.ok(r.width >= 2000 && r.height > 300, `${r.width}x${r.height}`);
  assert.equal(r.views.length, 7);
  assert.deepEqual(r.views[0].preview, { yaw: -90, pitch: 0 });
  assert.ok(r.views.find((v) => v.view === 'q3').preview.pos, 'a perspective view lists the placed camera');
  assert.throws(() => normSheet(base({ views: { d: { detail: { of: 'nope', box: [0, 0, 1, 1] } } } })), /detail must be/);
});

test('A form (shared with FM1): faces lit by their normal in any view, ridges, mirror', () => {
  const bp = { units: 'm', views: {}, form: { points: { a: [0.2, 0.5, -1], b: [0.2, 0.5, 1], c: [0, 0.7, 1], d: [0, 0.7, -1] }, faces: [['a', 'b', 'c', 'd'], ['a', 'zz', 'b']], ridges: [['a', 'b']], mirror: true }, sheet: { views: { front: { cam: 'front' }, q3: { cam: { yaw: 40, pitch: 30 } } } } };
  const F = formOf(bp);
  assert.equal(F.faces.length, 2); assert.equal(F.ridges.length, 2); assert.equal(F.missing, 1);
  const M = formOf({ form: { mirror: 'x', points: { a: [0.2, 0, 0], b: [0.2, 0, 1], c: [0, 0.3, 1] }, masses: [{ id: 'hull', faces: [{ pts: ['a', 'b', 'c'], id: 'top' }], ridges: [{ ids: ['a', 'b'], crease: 'hard' }] }] } });
  assert.deepEqual([M.faces.length, M.ridges.length, M.faces[0].id], [2, 2, 'top']); // FM1 masses, mirror:"x"
  const r = renderSheet(bp, { width: 1024 });
  const c = r.L.cells[0], v = r.rendered.get('front');
  let painted = 0; for (let i = 0; i < c.W * c.H; i++) if (v.rgba[i * 4] > 120) painted++;
  assert.ok(painted > 200, 'the faces are drawn in the front view');
});

test('B shading: tones follow the light, smooth and facet fills, line kinds, shadow / ao / rim / glow / glass / swatch', () => {
  const g = [0.5, 0.5, 0.5];
  assert.ok(toneOf(g, 0)[0] < toneOf(g, 0.6)[0] && toneOf(g, 0.6)[0] < toneOf(g, 1)[0]);
  const paint = [
    { fill: sq(-1, 0, -0.2, 0.6), n: [0, 1, 0.3], id: 'up' }, { fill: sq(0, 0, 0.8, 0.6), n: [0, -1, 0.3], id: 'down' },
    { fill: sq(-1, 0.7, 0.8, 1.3), shade: 'facet', facets: 30, id: 'fac' }, { fill: sq(-1, 1.4, 0.8, 2), shade: 'smooth', id: 'sm' },
    { shadow: 'cast', of: 'up' }, { ao: 'down' }, { rim: 'sm' }, { glow: sq(0.9, 0, 1, 0.1), r: 0.05 }, { fill: sq(0.9, 0.2, 1.2, 0.5), glass: true },
    { line: [[-1, 2.1], [0.8, 2.1]], kind: 'hidden' }, { line: [[-1, 2.2], [0.8, 2.2]], kind: 'center' }, { swatch: { col: '#c04020', rough: 0.3, metal: 1, note: 'ACCENT' }, at: [1.1, 1.8] },
  ];
  const bp = { units: 'm', views: {}, sheet: { light: [0, 1, 0.3], views: { v: { cam: 'front', paint, frame: [-1.2, -0.2, 1.4, 2.4] } } } };
  const r = renderSheet(bp, { width: 1024 }), c = r.L.cells[0], v = r.rendered.get('v'), [x0, y0] = v.ctx.tf([-0.6, 0.3]), [x1, y1] = v.ctx.tf([0.4, 0.3]);
  assert.ok(lum(v.rgba, c.W, Math.round(x0), Math.round(y0)) > lum(v.rgba, c.W, Math.round(x1), Math.round(y1)) + 30, 'a face toward the light is lighter');
  // facets: several distinct flat tones
  const tones = new Set(); for (let u = -0.9; u < 0.7; u += 0.05) { const [x, y] = v.ctx.tf([u, 1.0]); tones.add(Math.round(lum(v.rgba, c.W, Math.round(x), Math.round(y)))); }
  assert.ok(tones.size >= 4, `facet tones ${tones.size}`);
  // smooth: the top edge (toward the light) is lighter than the bottom edge
  const [sx, st] = v.ctx.tf([-0.1, 1.97]), [, sb] = v.ctx.tf([-0.1, 1.43]);
  assert.ok(lum(v.rgba, c.W, Math.round(sx), Math.round(st)) > lum(v.rgba, c.W, Math.round(sx), Math.round(sb)));
  // deterministic
  const r2 = renderSheet(bp, { width: 1024 });
  assert.ok(Buffer.from(r.data).equals(Buffer.from(r2.data)));
  assert.throws(() => normSheet({ units: 'm', views: {}, sheet: { views: { v: { paint: [{ fill: sq(0, 0, 1, 1), shade: 'shiny' }] } } } }), /shade must be/);
  assert.throws(() => normSheet({ units: 'm', views: {}, sheet: { views: { v: { paint: [{ pts: [[0, 0]] }] } } } }), /one key/);
});

test('C brushes: hard / soft / air / marker / erase / smudge, taper, layers with blend and clip masks', () => {
  const W = 64, H = 32, line = [[8, 16], [56, 16]];
  const hard = brushMask(W, H, 'hard', line, 8), soft = brushMask(W, H, 'soft', line, 8), air = brushMask(W, H, 'air', line, 8), mk = brushMask(W, H, 'marker', line, 8);
  assert.equal(hard[16 * W + 32], 1); assert.ok(soft[16 * W + 32] > 0.9 && soft[19 * W + 32] < hard[19 * W + 32]);
  assert.ok(air[16 * W + 32] > 0 && air[16 * W + 32] < 1); assert.ok(mk[16 * W + 32] > 0.9);
  const tp = brushMask(W, H, 'hard', line, 8, { taper: 'both' }); assert.ok(tp[19 * W + 9] < hard[19 * W + 9] || tp[19 * W + 9] === 0, 'taper thins the ends');
  const L = new Layer(W, H); paintInto(L.buf, hard, [1, 0, 0], 1);
  paintInto(L.buf, brushMask(W, H, 'hard', [[32, 4], [32, 28]], 6), null, 1, 'erase');
  assert.equal(L.buf[(16 * W + 32) * 4 + 3], 0, 'erased');
  const before = L.buf[(16 * W + 44) * 4]; smudge(L, [[20, 16], [44, 16]], 8, 0.8); assert.ok(Number.isFinite(L.buf[(16 * W + 44) * 4]) && before >= 0);
  // multiply darkens what is below; a clip mask limits it
  const B = new Float32Array(W * H * 4); paintInto(B, new Float32Array(W * H).fill(1), [0.8, 0.8, 0.8], 1);
  const S = new Layer(W, H, { blend: 'multiply' }); paintInto(S.buf, new Float32Array(W * H).fill(1), [0.5, 0.5, 0.5], 1);
  const clip = maskOf(W, H, [[[0, 0], [32, 0], [32, 32], [0, 32]]]);
  compositeLayer(B, S, clip);
  assert.ok(Math.abs(B[(16 * W + 8) * 4] - 0.4) < 0.01 && Math.abs(B[(16 * W + 50) * 4] - 0.8) < 0.01);
  assert.equal(delaunay([[0, 0], [1, 0], [0, 1], [1, 1]]).length, 2);
  // the sheet: a stroke list with layers, a layer clip and per-point widths
  const bp = { units: 'm', views: {}, sheet: { views: { v: { cam: 'front', frame: [0, 0, 2, 1], layers: [{ id: 'base' }, { id: 'shade', blend: 'multiply', clip: 'r', a: 0.8 }], paint: [
    { fill: sq(0.1, 0.1, 1.9, 0.9), id: 'r', layer: 'base' }, { brush: 'soft', pts: [[0, 0.5], [2, 0.5]], w: [0.05, 0.3], col: '#000000', layer: 'shade' },
    { brush: 'marker', pts: [[0.2, 0.2], [1.8, 0.2]], w: 0.04, tone: 'hi' }, { brush: 'erase', pts: [[1, 0], [1, 1]], w: 0.05, layer: 'base' }, { hatch: sq(0.2, 0.6, 0.6, 0.85), gap: 0.03, cross: true },
    { stamp: 'grime', in: 'r', seed: 4 }, { stamp: 'scratch', in: 'r', seed: 2 }, { stamp: 'noise', in: 'r' }, { stamp: 'speckle', at: [1.5, 0.5], r: 0.2 }] } } } };
  const r = renderSheet(bp, { width: 800 }), v = r.rendered.get('v'), c = r.L.cells[0];
  const [ex, ey] = v.ctx.tf([1, 0.7]), [ox2, oy2] = v.ctx.tf([0.05, 0.5]);
  assert.ok(lum(v.rgba, c.W, Math.round(ex), Math.round(ey)) < 60, 'the eraser opened the base layer');
  assert.ok(lum(v.rgba, c.W, Math.round(ox2), Math.round(oy2)) < 60, 'the clipped shade layer does not paint outside its clip');
});

test('D construction versus concept: builders ignore paint, review finds unbuilt paint', async () => {
  const sheet = { views: { side: { paint: [{ fill: 'body', shade: 'facet' }, { fill: sq(-0.6, 0.6, -0.2, 0.9), tone: 'dark', id: 'fin' }] } } };
  await tool({ action: 'blueprint', name: 'ds_plain', blueprint: base(), sheet: false });
  await tool({ action: 'build_layers', name: 'ds_plain' });
  await tool({ action: 'blueprint', name: 'ds_paint', blueprint: base(sheet), sheet: false });
  await tool({ action: 'build_layers', name: 'ds_paint' });
  const strip = (n) => JSON.stringify(modelDefs(E).get(n).parts);
  assert.equal(strip('ds_plain'), strip('ds_paint'), 'concept paint does not change what is built');
  const rv = reviewSheet(base(sheet));
  assert.equal(rv[0].view, 'side');
  assert.ok(rv[0].unbuilt.some((x) => x.box_m[0] < -0.4 && x.box_m[3] > 0.7), JSON.stringify(rv[0].unbuilt));
  const t = await tool({ action: 'blueprint', name: 'ds_paint', review: true, sheet: false });
  assert.match(t.text, /sheet_review/);
  assert.match(t.text, /painted, no path or form behind it/);
  const noCons = reviewSheet({ units: 'm', views: {}, sheet: { views: { q: { cam: { yaw: 20, pitch: 10 }, paint: [{ fill: sq(0, 0, 1, 1) }] } } } });
  assert.equal(noCons[0].construction, 'none'); assert.match(noCons[0].hint, /form points/);
});

test('D compare: the model from a sheet view camera against its painted concept; preview renders the same camera', async () => {
  const sheet = { views: { side: { paint: [{ fill: 'body', shade: 'smooth' }] }, q3: { cam: { yaw: -35, pitch: 25, persp: true, fov: 35 }, underlay: 'model' } } };
  await tool({ action: 'blueprint', name: 'ds_cmp', blueprint: base(sheet), sheet: false });
  await tool({ action: 'build_layers', name: 'ds_cmp' });
  const r = E.run('model_compare', { name: 'ds_cmp', views: ['sheet:side'] });
  assert.equal(r.against, 'design sheet');
  assert.ok(r.views[0].iou > 0.8, `iou ${r.views[0].iou}`);
  for (const k of ['tone', 'edges_f1']) assert.ok(Number.isFinite(r.views[0][k]));
  assert.ok(fs.existsSync(r.overlay));
  const p = await E.run('model_preview', { name: 'ds_cmp', views: ['sheet:q3', 'sheet:side'], size: 128, renderer: 'software' });
  assert.ok(p.image && p.views.length === 2);
  const s = await tool({ action: 'blueprint', name: 'ds_cmp', sheet: { view: 'q3', size: 900 } });
  assert.ok(s.image); assert.match(s.text, /"view":"q3"/);
  assert.doesNotMatch(s.text, /sheet_note/); // the model is built: the underlay renders
});

test('E patch: add / set / remove by id and put keys, without re-sending the blueprint', async () => {
  const p = patchBlueprint(base({ views: { side: { paint: [{ fill: 'body', id: 'skin' }] } } }), { add: { side: [{ id: 'fin', pts: sq(0, 0.6, 0.2, 0.8), depth: 0.02 }], 'sheet:side': [{ brush: 'soft', pts: [[0, 0], [1, 0]], id: 's1' }] }, set: { 'side:body': { depth: 0.5 }, 'sheet:side:skin': { shade: 'facet' } }, remove: ['top:body'], put: { 'sheet.light': [0, 1, 0], 'sheet.views.q3': { cam: { yaw: 30, pitch: 20 } } } });
  assert.deepEqual(p.changed, { added: 2, set: 2, removed: 1, put: 2 });
  assert.equal(p.bp.views.side.paths.length, 2); assert.equal(p.bp.views.side.paths[0].depth, 0.5); assert.equal(p.bp.views.top.paths.length, 0);
  assert.equal(p.bp.sheet.views.side.paint[0].shade, 'facet'); assert.ok(p.bp.sheet.views.q3);
  assert.throws(() => patchBlueprint(base(), { set: { 'side:nope': { depth: 1 } } }), /no "nope" in side \(ids: body\)/);
  assert.throws(() => patchBlueprint(base(), { add: { side: [{ id: 'body', pts: BODY }] } }), /already there/);
  assert.throws(() => patchBlueprint(base(), { put: { '__proto__.x': 1 } }), /plain dotted key/);
  await tool({ action: 'blueprint', name: 'ds_patch', blueprint: base(), sheet: false });
  const t = await tool({ action: 'blueprint', name: 'ds_patch', patch: { set: { 'side:body': { depth: 0.4 } }, add: { side: [{ id: 'fin', pts: sq(0, 0.6, 0.2, 0.8), depth: 0.02 }] } }, sheet: false });
  assert.match(t.text, /"patched":\{"added":1,"set":1/);
  assert.equal(modelDefs(E).get('ds_patch').blueprint.views.side.paths.length, 2);
});

test('E rooms from inside, decals and items as built, labels, the classic sheet at one scale', async () => {
  const bp = { units: 'm', rooms: { pit: { pts: [[0, 0], [3, 0], [3, 2.5], [0, 2.5]], h: 2.4, items: [{ kind: 'seat', at: [1.5, 1.2], id: 'pilot' }, { kind: 'console', at: [1.5, 0.4], id: 'dash' }] } } };
  const t = await tool({ action: 'blueprint', name: 'ds_room', blueprint: bp });
  assert.ok(t.image);
  for (const v of ['rooms_plan', 'pit_wall0', 'eye_pilot']) assert.match(t.text, new RegExp(`"view":"${v}"`));
  const S = normSheet({ ...bp, sheet: { views: { plan: { cam: 'top' }, eye: { cam: { eye: 'pilot', fov: 75 } } } } });
  assert.ok(S.rooms[0].items.length === 2 && S.rooms[0].items.every((i) => i.boxes.length > 0), 'items are drawn from the boxes they are built from');
  const r = renderSheet({ ...bp, sheet: { views: { plan: { cam: 'top' } } } }, { width: 800 });
  assert.ok(r.rendered.get('plan').ctx.labels.length >= 3);
  // decals as they will be built (text, hazard)
  const dec = { units: 'm', views: { side: { paths: [{ id: 'plate', pts: sq(0, 0, 1, 0.4), depth: 0.02 }, { id: 'tag', op: 'decal', text: 'A1', pts: sq(0.1, 0.1, 0.5, 0.3), material: 'label', text_color: '#101010' }, { id: 'hz', op: 'decal', pattern: 'hazard', color2: '#101010', pts: sq(0.6, 0.1, 0.9, 0.3), material: 'warning' }] } }, sheet: {} };
  const d = renderSheet(dec, { width: 800 }), c = d.L.cells[0], v = d.rendered.get('side');
  let dark = 0; for (let u = 0.12; u < 0.48; u += 0.01) { const [x, y] = v.ctx.tf([u, 0.2]); if (lum(v.rgba, c.W, Math.round(x), Math.round(y)) < 60) dark++; }
  assert.ok(dark >= 2, 'decal lettering is drawn');
  // classic sheet: the front view keeps the side view's scale
  const cls = await tool({ action: 'blueprint', name: 'ds_classic', blueprint: { units: 'm', views: { side: { paths: [{ id: 'b', pts: sq(0, 0, 4, 1), depth: 1 }] }, front: { paths: [{ id: 'b', pts: sq(-0.5, 0, 0.5, 1), depth: 4 }] } } } });
  const sh = JSON.parse(cls.text).sheet;
  assert.equal(sh[0].px_per_m, sh[1].px_per_m);
});

test('checkSheet reports problems in the validation', () => {
  assert.deepEqual(checkSheet(base()), []);
  assert.match(checkSheet(base({ views: { v: { cam: 'side', paint: [{ fill: 'nope' }] } } }))[0], /no region "nope"/);
  assert.ok(Object.keys(PRESETS).includes('three_quarter'));
  assert.ok(renderView);
});
