// X10: short replies, patches by id, and tool bugs found in round four (neutral made-up shapes).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { closePreview } from '../src/preview3/service.js';

after(() => closePreview());

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x10-'));
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}b`, `${p}c`, `${p}d`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];
/** Reply bytes as a client reads them (the image bytes left out). */
const bytes = (r) => JSON.stringify(r, (k, v) => (k === 'image' ? undefined : v)).length;

/** A grid of n small boxes; 14 share one material that is not in the library (one warning text each). */
function manyBoxes(n) {
  const points = {}, masses = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 20) * 0.3, z = Math.floor(i / 20) * 0.3, p = `m${i}_`;
    Object.assign(points, P8(x, 0, z, x + 0.2, 0.2, z + 0.2, p));
    masses.push({ id: `box${i}`, faces: BOXF(p), ...(i < 14 ? { material: 'no_such_paint' } : {}), ...(i === 3 ? { detail: [{ rail: [`${p}d`, `${p}h`], w: 0.04, h: 0.03 }, { groove: [`${p}b`, `${p}c`], w: 0.02, d: 0.015 }] } : {}) });
  }
  return { points, masses };
}

test('X10 item 1: a 200-mass form patch reply lists the changed mass and a summary (under 4 KB); reply:"full" has it all', () => {
  const e = new Engine({ home: tmp() });
  const form = manyBoxes(200);
  const store = e.run('model_form', { name: 'grid', form });
  // a whole store of many masses: problems listed, the rest summed, identical warnings once
  assert.ok(bytes(store) < 6000, `store reply ${bytes(store)} bytes`);
  const r = e.run('model_form', { name: 'grid', patch: { points: { m5_g: [1.75, 0.3, 0.2] } } });
  const n = bytes(r);
  assert.ok(n < 4000, `patch reply ${n} bytes`);
  assert.deepEqual(r.masses.map((m) => m.mass), ['box5'], 'only the mass whose point moved is listed');
  assert.equal(r.masses_rest.count, 199);
  assert.equal(r.masses_rest.faces, 199 * 6);
  // the store names the repeated warning once with its masses; the patch only counts the unchanged ones
  const w = store.warnings_shared.find((x) => /no_such_paint/.test(x.warning));
  assert.ok(w, JSON.stringify(store.warnings_shared));
  assert.match(r.masses_rest.warnings, /1 warning texts on 13 masses/);
  assert.match(r.masses[0].surface_warnings[0], /no_such_paint/, 'the changed mass keeps its own warning');
  assert.equal(w.masses.length, 13, 'the 14 masses named once (12 ids + "+2 more")');
  assert.match(w.masses.at(-1), /\+2 more/);
  // the built detail is counted per mass, so a groove or rail is visible without a render
  assert.deepEqual(r.masses_rest.detail, { rail: 1, groove: 1 });
  const full = e.run('model_form', { name: 'grid', patch: { points: { m5_g: [1.7, 0.3, 0.2] } }, reply: 'full' });
  assert.equal(full.masses.length, 200);
  assert.ok(!full.masses_rest);
  const b3 = full.masses.find((m) => m.mass === 'box3');
  assert.deepEqual(b3.detail, { rail: 1, groove: 1 });
  assert.match(b3.surface_warnings[0], /no_such_paint/);
  // nothing in the full reply is missing from the short one except the per-mass lines it sums
  for (const k of Object.keys(full)) if (k !== 'masses') assert.ok(k in r, `short reply lacks ${k}`);
  // a small form keeps the full list on a store
  const small = e.run('model_form', { name: 'two', form: manyBoxes(2) });
  assert.equal(small.masses.length, 2);
  console.log(`X10 sizes: store ${bytes(store)} B, patch ${n} B, full patch ${bytes(full)} B`);
});

test('X10 item 2: presentation {patch} changes one light / env field; a wrong env field fails at update; scene marks patch by id', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'crate', style: 'smooth', class: 'hero_prop', unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5 }] });
  const pres = { look: 'bay', env: { exposure: 0.7, ibl: 0.5 }, set: { kind: 'hangar_floor', color: '#2a2c30' }, light: [{ name: 'key', kind: 'directional', azimuth: 30, elevation: 40, intensity: 3, color: '#ffffff', shadow: true }, { name: 'fill', kind: 'directional', azimuth: 200, elevation: 20, intensity: 0.4, color: '#b9c4d6' }] };
  e.run('model_update', { name: 'crate', presentation: pres });
  const r = e.run('model_update', { name: 'crate', presentation: { patch: { env: { exposure: 0.6 }, light: { fill: { intensity: 0.8 } } } } });
  assert.deepEqual(r.presentation_patched, ['env.exposure', 'light']);
  const st = e.run('model_info', { name: 'crate' }).options.presentation;
  assert.equal(st.env.exposure, 0.6);
  assert.equal(st.env.ibl, 0.5, 'the other env field is kept');
  assert.equal(st.light.find((l) => l.name === 'fill').intensity, 0.8);
  assert.equal(st.light.find((l) => l.name === 'key').intensity, 3, 'the key light is kept');
  assert.equal(st.set.kind, 'hangar_floor');
  // add and remove a light by name
  e.run('model_update', { name: 'crate', presentation: { patch: { light: { fill: null, add: [{ name: 'pool', kind: 'point', at: [0, 1, 0], intensity: 2, color: '#ffaa55' }] } } } });
  assert.deepEqual(e.run('model_info', { name: 'crate' }).options.presentation.light.map((l) => l.name), ['key', 'pool']);
  // an unknown env field is refused at update (it used to pass and fail at the next preview)
  assert.throws(() => e.run('model_update', { name: 'crate', presentation: { env: { environment: 0.3 } } }), /presentation: .*environment.*fields/);
  assert.throws(() => e.run('model_update', { name: 'crate', presentation: { patch: { env: { exposur: 0.3 } } } }), /did you mean "exposure"/);
  assert.throws(() => e.run('model_update', { name: 'crate', presentation: { lights: [] } }), /presentation: .*no "lights"/);
  assert.equal(e.run('model_info', { name: 'crate' }).options.presentation.env.exposure, 0.6, 'nothing stored on a refused update');
  // a scene of placed models: one cloth mark and one placement changed by id, without re-sending the parts
  const marks = Array.from({ length: 30 }, (_, i) => ({ line: [[-0.4 + i * 0.02, -0.3], [-0.4 + i * 0.02, 0.3]], w: 0.01, color: '#d9d2cf', ...(i === 7 ? { id: 'stripe' } : {}) }));
  e.run('model_create', { name: 'table', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', id: 'mat', size: [1, 1], plane: 'xz', marks }, { type: 'model', id: 'box1', model: 'crate', at: [0, 0.01, 0] }] });
  const u = e.run('model_update', { name: 'table', set: { mat: { marks: { stripe: { w: 0.03 }, 0: null, add: [{ pts: [[0, 0], [0.1, 0], [0.1, 0.1]], color: '#ffffff' }] } }, box1: { at: [0.1, 0.01, 0] } } });
  assert.ok(u.triangles > 0);
  const parts = e.run('model_info', { name: 'table' }).parts_def;
  const mat = parts.find((p) => p.id === 'mat');
  assert.equal(mat.marks.length, 30, 'one removed, one added');
  assert.equal(mat.marks.find((m) => m.id === 'stripe').w, 0.03);
  assert.ok(mat.marks.at(-1).pts, 'the new mark is appended');
  assert.deepEqual(parts.find((p) => p.id === 'box1').at, [0.1, 0.01, 0]);
  assert.throws(() => e.run('model_update', { name: 'table', set: { mat: { marks: { nosuch: { w: 1 }, 2: { w: 0.02 } } } } }), /no item "nosuch"/);
});

test('X10 item 3: a stamp instance x span places it; ribs dir hint; unread instance fields named; the render guard names bad geometry', async () => {
  const e = new Engine({ home: tmp() });
  const body = { id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], x: [-0.02, 0.02], material: 'shell' };
  const rail = { id: 'teeth', stamp: 'rail', at: [-0.1, 0.1], params: { len: 0.14, h: 0.004, tooth: 0.003, pitch: 0.01 }, x: [-0.009, 0.009], edge_highlight: 0.5 };
  const r = e.run('model_blueprint', { name: 'blk', sheet: false, blueprint: { units: 'm', views: { side: { paths: [body, rail] } } } });
  assert.ok(r.warnings.some((w) => /teeth.*edge_highlight is not read on a stamp instance/.test(w)), JSON.stringify(r.warnings));
  e.run('model_build_layers', { name: 'blk' });
  const b = e.run('model_info', { name: 'blk' }).bounds_m;
  assert.ok(Math.abs(b.max[0] - 0.02) < 1e-6 && Math.abs(b.min[0] + 0.02) < 1e-6, `the rail sits inside the body's x span ${JSON.stringify(b)}`);
  // ribs with dir "u" stack upward out of the part: the warning says why and what to write
  const ribs = { id: 'top_teeth', stamp: 'ribs', at: [-0.1, 0.1], params: { n: 10, len: 0.004, w: 0.005, gap: 0.0095, dir: 'u' }, depth: [-0.008, 0.008] };
  const r2 = e.run('model_blueprint', { name: 'blk2', sheet: false, blueprint: { units: 'm', views: { side: { paths: [body, ribs] } } } });
  assert.ok(r2.warnings.some((w) => /top_teeth.*reaches.*dir:"u" stacks the ribs along \+v.*dir:"v"/.test(w)), JSON.stringify(r2.warnings));
  // the guard: a black shot is found, and a part with a non-finite vertex is named
  const { blackShots, badGeometry, blackReply } = await import('../src/preview3/renderguard.js');
  const { Mesh } = await import('../src/model/mesh.js');
  const W = 8, H = 8, black = { rgba: new Uint8Array(W * H * 4) }, lit = { rgba: new Uint8Array(W * H * 4).fill(90) };
  assert.deepEqual(blackShots([lit, black], W, H), [1]);
  const m = new Mesh(), tex = { key: 't' };
  m.face(tex, [[0, 0, 0], [1, 0, 0], [1, 1, 0]], [0, 0, 1], [[0, 0], [1, 0], [1, 1]]);
  m.tagFaces({ pid: 0 });
  const m2 = new Mesh();
  m2.face(tex, [[0, 0, 0], [1, 0, 0], [1, 1, 0]], [0, 0, 1], [[0, 0], [1, 0], [1, 1]]);
  m2.groups.get('t').pos[4] = NaN;
  m2.tagFaces({ pid: 1 });
  m.add(m2);
  const bad = badGeometry(m, (pid) => ['body', 'teeth'][pid]);
  assert.equal(bad[0].part, 'teeth');
  assert.ok(bad[0].non_finite >= 1);
  const rep = blackReply([0], [{ label: 'iso' }], m, (pid) => ['body', 'teeth'][pid]);
  assert.match(rep.render_black, /1 view came back near-uniformly black \(iso\)/);
  assert.match(rep.render_black_next, /hide:\["teeth"\]/);
});

test('X10 item 6: problems caught at store with the real cause: rod pts:[], anchors, edge_highlight on a rod, sheet views as a list', () => {
  const e = new Engine({ home: tmp() });
  const body = { id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], x: [-0.02, 0.02] };
  const cable = { id: 'hose', pts: [], rod: { from: 'jack_a', to: [0.15, 0.05], r: 0.004, sag: 0.02 }, x_at: 0.03, edge_highlight: 0.5 };
  const bad = { id: 'sliver', pts: [[0, 0], [0.1, 0]] };
  const bp = { units: 'm', anchors: { jack_a: [-0.1, 0.05] }, views: { side: { paths: [body, cable, bad] } } };
  const r = e.run('model_blueprint', { name: 'kit', sheet: false, blueprint: bp });
  assert.equal(r.stored, false);
  assert.ok(r.problems.some((p) => /sliver/.test(p)), JSON.stringify(r.problems));
  assert.ok(!r.problems.some((p) => /anchor/.test(p)), `a valid anchor is not blamed: ${JSON.stringify(r.problems)}`);
  assert.ok(!r.problems.some((p) => /hose/.test(p)), `pts:[] on a rod is not an outline: ${JSON.stringify(r.problems)}`);
  // without the bad path it stores; pts:[] is dropped (said), edge_highlight on the rod builds and is named as doing nothing
  const r2 = e.run('model_blueprint', { name: 'kit', sheet: false, blueprint: { ...bp, views: { side: { paths: [body, cable] } } } });
  assert.equal(r2.stored, true, JSON.stringify(r2.problems));
  assert.ok(r2.auto_fixed.some((f) => /hose.*pts:\[\] dropped/.test(f)));
  assert.ok(r2.warnings.some((w) => /hose.*edge_highlight.*does nothing/.test(w)));
  const b = e.run('model_build_layers', { name: 'kit' });
  assert.ok(b.parts >= 2, JSON.stringify(b));
  // sheet views as a list of {id, ..} work; a list without ids says the right form
  const s = e.run('model_blueprint', { name: 'kit', sheet: { views: [{ id: 'plain_side', cam: 'side' }] } });
  assert.deepEqual(s.sheet_views_stored, ['plain_side']);
  assert.throws(() => e.run('model_blueprint', { name: 'kit', sheet: { views: [{ cam: 'side' }] } }), /object keyed by view id/);
});

test('X10 item 4: text marks read upright and unmirrored for the reader, on every plane and side; angle turns any mark', async () => {
  const { resolveRead } = await import('../src/model/markread.js');
  const { markLoops } = await import('../src/model/marks.js');
  const P3 = { xz: (a, b) => [a, 0, b], xy: (a, b) => [a, b, 0], zy: (a, b) => [0, b, a] };
  const N3 = { xz: [0, 1, 0], xy: [0, 0, 1], zy: [1, 0, 0] }, FLIP = { xz: 'v', xy: false, zy: 'u' };
  const cen = (L) => { let s = [0, 0], n = 0; for (const P of L.loops) { let A = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i++) A += P[j][0] * P[i][1] - P[i][0] * P[j][1]; A = Math.abs(A / 2); const c = P.reduce((a, q) => [a[0] + q[0] / P.length, a[1] + q[1] / P.length], [0, 0]); s[0] += c[0] * A; s[1] += c[1] * A; n += A; } return [s[0] / n, s[1] / n]; };
  const box = (L) => { const u = L.loops.flat().map((q) => q[0]), v = L.loops.flat().map((q) => q[1]); return [(Math.min(...u) + Math.max(...u)) / 2, (Math.min(...v) + Math.max(...v)) / 2]; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const readers = { xz: [undefined, '+z', '-z', '+x', '-x', [0.3, 1, -0.8], 'back'], xy: [undefined, 'back', '-z', [1, 0.2, 1]], zy: [undefined, 'back', '-x', [1, 1, 0.2]] };
  for (const pl of Object.keys(P3)) for (const rf of readers[pl]) {
    const o = P3[pl](0, 0), uw = P3[pl](1, 0).map((x, i) => x - o[i]), vw = P3[pl](0, 1).map((x, i) => x - o[i]), n0 = N3[pl];
    const frame = { uw, vw, n0, flip0: FLIP[pl] };
    const mk = (text, align) => { const m = resolveRead({ text, at: [0, 0], h: 0.1, align, ...(rf !== undefined ? { read_from: rf } : {}) }, frame, undefined, 'm'); return markLoops(m, 'm', FLIP[pl]); };
    const w3 = (p) => P3[pl](p[0], p[1]);
    const T = mk('T', 'left'), TT = mk('TT', 'left');
    const R = w3(cen(TT).map((x, i) => x - cen(T)[i])), U = w3(cen(T).map((x, i) => x - box(T)[i]));
    const d = rf === undefined ? n0 : rf === 'back' ? n0.map((x) => -x) : typeof rf === 'string' ? { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] }[rf] : rf;
    // a viewer at d reads it unmirrored: reading x up points toward the viewer
    // (a reader beside a floor or a wall still sees its outward face: the eye is off the sheet on that side)
    const eye = dot(d, n0) === 0 ? d.map((x, i) => x + 0.5 * n0[i]) : d;
    assert.ok(dot(cross(R, U), eye) > 0, `${pl} read_from ${JSON.stringify(rf)}: mirrored (R ${R}, U ${U})`);
    // and upright: the letter tops point away from a reader standing beside the sheet
    const inPlane = d.map((x, i) => x - dot(d, n0) * n0[i]);
    if (Math.hypot(...inPlane) > 0.2) assert.ok(dot(U, inPlane) < 0, `${pl} read_from ${JSON.stringify(rf)}: upside down`);
  }
  // angle turns a line mark about its centre; a text angle adds to rot
  const L0 = markLoops({ line: [[0, 0], [1, 0]], w: 0.1 }), L90 = markLoops({ line: [[0, 0], [1, 0]], w: 0.1, angle: 90 });
  const span = (L, k) => { const a = L.loops.flat().map((q) => q[k]); return Math.max(...a) - Math.min(...a); };
  assert.ok(Math.abs(span(L90, 1) - span(L0, 0)) < 1e-9 && Math.abs(span(L90, 0) - span(L0, 1)) < 1e-9);
  const t30 = markLoops({ text: 'AB', at: [0, 0], h: 0.1, angle: 30 }), r30 = markLoops({ text: 'AB', at: [0, 0], h: 0.1, rot: 30 });
  assert.deepEqual(t30.loops, r30.loops);
  // big stepped letters in one mark on a cloth, read from the far side, build
  const e = new Engine({ home: tmp() });
  const r = e.run('model_create', { name: 'mat', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', size: [1.2, 0.8], plane: 'xz', read_from: '-z', mark_style: 'stepped', mark_cell: 0.01, marks: [{ text: 'DO NOT', at: [0, 0], h: 0.12, weight: 1, color: '#eeeeee' }, { frame: [-0.5, -0.3, 0.5, 0.3], w: 0.02, angle: 12, color: '#eeeeee' }] }] });
  assert.ok(r.triangles > 0);
});

test('X10 item 5: the sheet states the axes of each view; an image underlay can be flipped to match them', async () => {
  const { renderSheet, flipImage, axesOf, basisOf } = await import('../src/model/dsheet.js');
  const [xc, yc, zc] = basisOf(-90, 0);
  assert.deepEqual(axesOf({ xc, yc, zc }).right, '+z', 'the side view runs +z to the right');
  assert.equal(axesOf({ xc, yc, zc }).from, '-x');
  // a 2 x 1 image: red left, blue right; flip u swaps them
  const img = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
  assert.deepEqual([...flipImage(img, 'u').data], [0, 0, 255, 255, 255, 0, 0, 255]);
  const bp = { units: 'm', views: { side: { paths: [{ id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], depth: [-0.02, 0.02] }] } }, sheet: { views: { side: { cam: 'side', underlay: { image: 'ref', box: [-0.3, -0.1, 0.3, 0.2] } } } } };
  const r0 = renderSheet(bp, { images: { ref: img } });
  assert.match(r0.views[0].axes, /right \+z, up \+y, seen from -x/);
  assert.match(r0.views[0].underlay_note, /u = right/);
  const r1 = renderSheet({ ...bp, sheet: { views: { side: { ...bp.sheet.views.side, underlay: { ...bp.sheet.views.side.underlay, flip: 'u' } } } } }, { images: { ref: img } });
  assert.notDeepEqual([...r0.data], [...r1.data], 'flip changes the drawn underlay');
});

test('X10 item 7: the overlay paints a decal by its glyphs (the clear backing plate is not drawn)', async () => {
  const { meshShade, overlayImage } = await import('../src/formops.js');
  const { buildForm, formMesh } = await import('../src/model/form.js');
  const { meshTris3 } = await import('../src/model/compare2.js');
  const { camOf } = await import('../src/model/formcam.js');
  const form = { points: P8(-0.5, 0, -0.5, 0.5, 0.4, 0.5), masses: [{ id: 'box', faces: BOXF().map((f, i) => (i === 1 ? { id: 'front', pts: f } : f)), decals: [{ face: 'front', text: 'I', size: [0.6, 0.3] }] }] };
  const built = buildForm(form);
  const mesh = formMesh(built, {}, { tex: (r) => ({ key: String(r), width: 64, height: 64 }) });
  const S = meshShade(mesh), T = meshTris3(mesh, 32);
  const dec = S.filter((s) => s.alpha);
  assert.ok(dec.length > 0, 'decal triangles carry their alpha');
  // over a black photo, the front view: the decal plate corners stay the box colour, not a grey plate
  const img = { width: 200, height: 200, data: new Uint8ClampedArray(200 * 200 * 4).fill(0) };
  const cam = camOf({ pos: [0, 0.2, 3], look: [0, 0.2, 0], fov: 30, size: [200, 200] });
  const withS = overlayImage(img, cam, T, built, { diff: false, wire: false, labels: false, opacity: 1 }, S).img;
  const noA = overlayImage(img, cam, T, built, { diff: false, wire: false, labels: false, opacity: 1 }, S.map((s) => ({ ...s, alpha: null }))).img;
  let differ = 0;
  for (let i = 0; i < withS.data.length; i += 4) if (withS.data[i] !== noA.data[i]) differ++;
  assert.ok(differ > 50, `the clear part of the plate is no longer painted (${differ} px differ)`);
});

test('X10 item 8: set floor "y0" | height | lowest, the reply states the height and why', async () => {
  const { resolveSet } = await import('../src/preview3/stagepresets.js');
  assert.equal(resolveSet({ kind: 'hangar_floor', floor: 'y0' }).floor, 0);
  assert.equal(resolveSet({ kind: 'hangar_floor', floor: 0.25 }).floor, 0.25);
  assert.equal(resolveSet({ kind: 'hangar_floor' }).floor, undefined, 'default unchanged');
  assert.throws(() => resolveSet({ kind: 'pad', floor: 'ground' }), /set\.floor/);
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'hover', style: 'smooth', class: 'hero_prop', unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.4, d: 0.5, at: [0, 0.35, 0] }] });
  const r = await e.run('model_preview', { name: 'hover', look: 'bay', set: { kind: 'hangar_floor', floor: 'y0' }, views: ['side'], size: 128 });
  if (!/three/.test(r.renderer)) return;   // no browser here: the parsing above is the check
  assert.match(r.set, /floor at y 0 m/);
  assert.equal(r.floor, 'set.floor y0');
  const r2 = await e.run('model_preview', { name: 'hover', look: 'bay', set: 'hangar_floor', views: ['side'], size: 128 });
  assert.match(r2.set, /floor at y 0\.3\d* m/);
  assert.match(r2.floor, /lowest point/);
});

test('X10 item 9: a rod / cable mass inside a form runs between named form points (sag, wires, clips, mirror)', () => {
  const e = new Engine({ home: tmp() });
  const form = { mirror: 'x', points: { ...P8(0.1, 0, -0.3, 0.4, 0.3, 0.3), jack: [0.25, 0.3, -0.2], plug: [0.25, 0.3, 0.2] }, masses: [{ id: 'console', faces: BOXF() }, { id: 'hose', rod: { from: 'jack', to: 'plug', r: 0.01, sag: 0.05, wires: 2, clips: [{ at: 0.5 }] }, material: 'rubber' }] };
  const r = e.run('model_form', { name: 'pit', form, reply: 'full' });
  const h = r.masses.find((m) => m.mass === 'hose');
  assert.ok(h && h.rod && h.triangles > 0, JSON.stringify(h));
  assert.equal(h.wires, 4, 'two wires, mirrored to the other side');
  // a patch moves the cable's end point: only the hose (and nothing else) is listed
  const p = e.run('model_form', { name: 'pit', patch: { points: { plug: [0.25, 0.25, 0.25] } } });
  assert.deepEqual(p.masses.map((m) => m.mass), ['hose']);
  assert.throws(() => e.run('model_form', { name: 'pit', patch: { masses: { hose2: { rod: { from: 'nowhere', to: 'plug', r: 0.01 } } } } }), /no point "nowhere"/);
  const b = e.run('model_info', { name: 'pit' }).bounds_m;
  assert.ok(b.min[0] < -0.2 && b.max[0] > 0.2);
});
