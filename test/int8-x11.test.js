// INT8: package X11 (vector fonts, badges, stamps, barcodes; set fixtures, floor insets, cloth ground; material merge;
// glare warning) working with X7 (skin detail), X8 (trace), X9 (contrast, one-key shadow, shadow strength, layered
// wear), X12 (scattered grime, painted_white, satin) and X4 (pool light), on neutral made-up shapes.
// Smoke renders: INT8_EVIDENCE=docs/plans/evidence/INT8.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { mergeMaterials } from '../src/model/matmerge.js';
import { markLoops, marksBounds } from '../src/model/marks.js';
import { resolveSet } from '../src/preview3/stagepresets.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-int8-'));
const EV = process.env.INT8_EVIDENCE || null;
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const L3 = (img, x, y) => { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += lum(img.data, ((Math.round(y) + dy) * img.width + Math.round(x) + dx) * 4); return s / 9; };
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { if (e instanceof PreviewError && e.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${e.message}`; else throw e; }
  await s.close();
}
after(() => closePreview());
const withService = async (fn) => { const s = new RenderService(); const old = setPreviewService(s); try { return await fn(); } finally { setPreviewService(old); await s.close(); } };
const diffStats = (A, B) => {
  let sum = 0, over = 0;
  for (let i = 0; i < A.data.length; i += 4) { let m = 0; for (let k = 0; k < 3; k++) { const d = Math.abs(A.data[i + k] - B.data[i + k]); sum += d; m = Math.max(m, d); } if (m > 8) over++; }
  return { mean: sum / (A.data.length * 0.75), share: over / (A.data.length / 4) };
};

// ---- 1. X11 material merge with X12 scattered grime and X9 layered wear ----------------------------------------------
test('1: the merge never joins groups whose grime differs; on plates with styled and layered grime the render stays in X11\'s bound; wear_drawn is unchanged', () => {
  // policy: two uniform wear variants that differ only in a grime field (style / tile / per-face offset) stay apart
  const grp = (name, extra) => ({ tex: { name, gen: true, wearBase: 'b', width: 2, height: 2, data: new Uint8ClampedArray(16).fill(140), ...extra }, pos: [0, 0, 0], nrm: [0, 1, 0], uv: [0, 0], idx: [0], faces: [{ v: 0, i: 0 }] });
  const mesh = (groups) => ({ groups: new Map(groups.map((g) => [g.tex.name, g])) });
  assert.equal(mergeMaterials(mesh([grp('a', { grime: 'patchy' }), grp('b', { grime: 'speckle' })])).merged.length, 0, 'different grime styles');
  assert.equal(mergeMaterials(mesh([grp('a', { tile: 3 }), grp('b', { tile: 1.2 })])).merged.length, 0, 'different grime tiles');
  assert.equal(mergeMaterials(mesh([grp('a', {}), { ...grp('b', {}), uvo: [0.3, 0.1] }])).merged.length, 0, 'a group with per-face offsets');
  assert.equal(mergeMaterials(mesh([grp('a', { grime: 'patchy' }), grp('b', { grime: 'patchy' })])).merged.length, 1, 'the same flat variant still merges');
  // plates in close greys: plain wear, X12 patchy and speckle grime (scattered), X9 layered grime + streaks
  const e = new Engine({ home: tmp() });
  const base = { amount: 0.3, edges: 0.5, cavity: 0.4, seed: 1 };
  const wears = [base, { ...base, grime: { style: 'patchy', amount: 0.6, coverage: 0.4, seed: 3 } }, { ...base, grime: { style: 'speckle', amount: 0.6, coverage: 0.4, seed: 5 } }, { ...base, grime: 0.4, streaks: 0.5 }, base, { ...base, grime: { style: 'patchy', amount: 0.6, coverage: 0.4, seed: 9, collect: 'edges' } }];
  const cols = ['#8c949c', '#8a929a', '#8b939b', '#8d959d', '#8e969e', '#8c949c'];
  const parts = cols.map((c, i) => ({ type: 'plate', size: [0.4, 0.3], t: 0.05, bevel: 0.01, at: [i * 0.5 - 1.25, 0, 0], color: c, wear: wears[i] }));
  const a = e.run('model_create', { name: 'mg', style: 'smooth', unwrap: false, parts });
  const b = e.run('model_create', { name: 'kp', style: 'smooth', unwrap: false, parts, merge_materials: false });
  assert.match(a.material_merge ?? '', /^\d+ -> \d+ materials/, JSON.stringify(a).slice(0, 300));
  assert.ok(a.material_merged.every((s) => !/grime|streak/.test(s)), `no grime / streak material merged: ${JSON.stringify(a.material_merged)}`);
  const gr = (r) => r.materials.filter((n) => /grime|streak/.test(n)).length;
  assert.equal(gr(a), gr(b), `every grime / streak material kept: ${gr(a)} of ${gr(b)}`);
  const view = { yaw: 25, pitch: 35 };
  const A = decodePNG(Buffer.from(e.run('model_preview', { name: 'mg', renderer: 'software', views: [view], size: 256 }).image));
  const B = decodePNG(Buffer.from(e.run('model_preview', { name: 'kp', renderer: 'software', views: [view], size: 256 }).image));
  const d = diffStats(A, B);
  console.log(`INT8 check 1: ${a.material_merge.split(':')[0]}; ${b.materials.length} kept; grime/streak ${gr(a)}; render mean ${d.mean.toFixed(3)} levels, ${(d.share * 100).toFixed(3)} % over 8`);
  assert.ok(d.mean < 1 && d.share < 0.002, `render change mean ${d.mean.toFixed(3)}, ${(d.share * 100).toFixed(3)} % over 8 levels`);
  // form masses with scattered grime and layered streaks: wear_drawn is the same with and without the merge
  const mass = (id, x, color, grime) => ({ id, box: { at: [x, 0.4, 0], size: [0.9, 0.8, 0.9] }, bevel: 0.04, facet: { size: 0.3, seed: 2 }, material: { color }, wear: { edges: 0.6, cavity: 0.4, ...(grime ? { grime } : {}), streaks: 0.4, seed: 1 } });
  const form = { mirror: false, masses: [mass('p', -1.5, '#8c949c', { style: 'patchy', amount: 0.7, coverage: 0.4, seed: 3 }), mass('q', -0.5, '#8c949c', { style: 'speckle', amount: 0.7, coverage: 0.4, seed: 3 }), mass('r', 0.5, '#8d959d', null)] };
  const f1 = e.run('model_form', { name: 'fm', form });
  const m1 = e.run('model_update', { name: 'fm' }).materials;
  e.run('model_update', { name: 'fm', merge_materials: false });
  const f2 = e.run('model_form', { name: 'fm', form });
  const m2 = e.run('model_update', { name: 'fm' }).materials;
  assert.deepEqual(f1.masses.map((m) => m.wear_drawn), f2.masses.map((m) => m.wear_drawn));
  assert.match(f1.masses[0].wear_drawn, /grime patchy 0\.7 on \d+ faces.*streaks 0\.4 on \d+ faces/);
  assert.equal(m1.filter((n) => /grime/.test(n)).length, m2.filter((n) => /grime/.test(n)).length, `patchy and speckle masses keep their own grime materials: ${m1.join(', ')}`);
});

// ---- 2. X11 marks on an X8 traced facet and an X7 skin-detailed face, through X12 painted_white satin ----------------
// a closed block 2 x 1 x 4 m (top and sides in 4 bays along z), seen by a known camera from +x +y +z
const TCAM = { pos: [3.2, 3, 5], look: [0, 0.4, 0], fov: 40, size: [800, 600] };
function block(material) {
  const points = {}, faces = [], zs = [-2, -1, 0, 1, 2];
  zs.forEach((z, k) => { points[`a${k}`] = [-1, 0, z]; points[`b${k}`] = [1, 0, z]; points[`c${k}`] = [1, 1, z]; points[`d${k}`] = [-1, 1, z]; });
  for (let k = 0; k < 4; k++) {
    const j = k + 1;
    faces.push([`d${k}`, `c${k}`, `c${j}`, `d${j}`], [`b${k}`, `a${k}`, `a${j}`, `b${j}`], [`c${k}`, `b${k}`, `b${j}`, `c${j}`], [`a${k}`, `d${k}`, `d${j}`, `a${j}`]);
  }
  faces.push(['a0', 'b0', 'c0', 'd0'], ['d4', 'c4', 'b4', 'a4']);
  return { mirror: false, points, masses: [{ id: 'body', faces, material }], cameras: { ref: { ...TCAM } } };
}
const tpx = (X) => camOf(TCAM).project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
const DECK = [[-0.7, 1, -1.7], [0.7, 1, -1.7], [0.7, 1, 0.3], [-0.7, 1, 0.3]];
const FLANK = [[1, 0.15, -1.7], [1, 0.85, -1.7], [1, 0.85, -0.5], [1, 0.15, -0.5]];
const traceArgs = () => ({ cam: 'ref', mass: 'body', polys: [{ id: 'deck', pts: DECK.map(tpx) }, { id: 'flank', pts: FLANK.map(tpx) }] });
const DARK = '#1c232b';
const MARKS = [
  { badge: 'chamfer', at: [0, 0.12], size: [0.9, 0.18], fill: '#d8a020', border: { w: 0.02, hazard: true, stripe: 0.02 }, text: 'BAY 4' },
  { text: 'UNIT 7', at: [0, -0.06], h: 0.12, font: 'sans', color: DARK },
  { stamp: { pts: [[0, 0], [10, 0], [5, 10]] }, at: [-0.3, -0.22], size: 0.06, count: 4, gap: 0.03, color: DARK },
];
const decalView = { pos: [4.2, 1.2, -1.1], look: [1, 0.5, -1.1], fov: 40 };
function marksModel(e, name, withMarks) {
  e.run('model_form', { name, form: block({ lib: 'painted_white', satin: 0.6 }) });
  const tr = e.run('model_form', { name, trace: traceArgs() });
  const [deck, flank] = tr.trace.ids;
  const r = e.run('model_form', { name, patch: { masses: { body: {
    detail: [{ skin: deck, op: 'cut', inset: 0.12, slats: { n: 6 }, frame: 0.04, sink: 0.1 }],
    decals: withMarks ? [{ face: flank, size: [1.1, 0.6], marks: MARKS }, { face: deck, size: [1.2, 0.4], marks: [{ text: 'A1', at: [0, 0], h: 0.2, font: 'sans_stencil', color: DARK }] }] : [],
  } } } });
  return { tr, r, m: r.masses.find((x) => x.mass === 'body') };
}
test('2: X11 badges, sans text and stamps on a traced facet and a skin-detailed facet build on painted_white satin (no warnings)', () => {
  const e = new Engine({ home: tmp() });
  const { tr, m } = marksModel(e, 'mk', true);
  assert.deepEqual(tr.trace.ids, ['body.deck', 'body.flank']);
  assert.deepEqual(m.skin, ['body.deck: cut placed 1 of 1'], JSON.stringify(m));
  assert.equal(m.skin_warnings, undefined);
  assert.equal(m.closed, true);
  assert.equal(m.traced.facets, 2);
  assert.ok(!(m.surface_warnings ?? []).length, JSON.stringify(m.surface_warnings));
  // a mark kind X11 added errors with the fix on the traced id too
  assert.throws(() => e.run('model_form', { name: 'mk', patch: { masses: { body: { decals: [{ face: 'body.flank', marks: [{ text: 'É', at: [0, 0], h: 0.1, font: 'sans' }] }] } } } }), /stamp/);
});
test('2: smoke render (three.js): the flank lettering reads dark on painted_white satin; the skin grille and deck lettering show', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    marksModel(e, 'mk', true); marksModel(e, 'pl', false);
    const shot = async (name, view) => decodePNG(Buffer.from((await e.run('model_preview', { name, renderer: 'three', look: 'showroom', set: false, views: [view], size: [640, 400] })).image));
    const r = await e.run('model_preview', { name: 'mk', renderer: 'three', look: 'showroom', set: false, views: [decalView, { pos: [3.4, 3.2, 3.6], look: [0, 0.5, -0.3], fov: 40 }], size: [640, 400] });
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'check2-marks-satin.png'), Buffer.from(r.image)); }
    const A = await shot('mk', decalView), B = await shot('pl', decalView);
    let dark = 0, yel = 0;
    for (let i = 0; i < A.data.length; i += 4) { if (lum(A.data, i) < lum(B.data, i) - 60) dark++; if (A.data[i] > A.data[i + 2] + 60 && B.data[i] < B.data[i + 2] + 20) yel++; }
    console.log(`INT8 check 2: ${dark} px darker by 60+ levels with the marks, ${yel} px yellow badge`);
    assert.ok(dark > 1500, `${dark} lettering / stamp pixels`);
    assert.ok(yel > 1500, `${yel} badge pixels`);
  });
});

// ---- 3. X11 set fixtures and light strip under X9 contrast 2.2 and the one-key shadow --------------------------------
const FIX = [
  { kind: 'console', wall: 'back', at: [-2.2, 0] }, { kind: 'pillar', wall: 'back', at: [-3.4, 0] }, { kind: 'pipe_run', wall: 'back', at: [0, 3.1], size: [6, 0.5, 0.3] },
  { kind: 'light_strip', wall: 'back', at: [0, 2.4], size: [2, 0.12, 0.1], intensity: 1.5 }, { kind: 'panel', wall: 'back', at: [1.6, 0.4] }, { kind: 'vent', wall: 'back', at: [3.2, 1] },
  { kind: 'door', wall: 'left', at: [0, 0] }, { kind: 'crate', wall: 'left', at: [2, 0] },
];
const SETX = (fixtures) => ({ kind: 'hangar_floor', insets: 0.7, bolts: 2, walls: { sides: ['back', 'left'], distance: 4, height: 4.5, panel: 1.5, fixtures } });
const KEY = [{ name: 'key', kind: 'directional', azimuth: 40, elevation: 40, intensity: 3, shadow: { strength: 0.9 } }];
test('3: fixtures and a light strip under contrast 2.2 and a one-key shadow: the strip lifts the wall, the model framing stays, no glare warning (three.js)', { skip: skipB || false, timeout: 400_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'bx', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.4, 0], size: [1, 0.8, 0.8] }, material: { color: '#8c9096' } }] } });
    const cam = { pos: [0, 1.7, 3.5], look: [0, 1.6, -4], fov: 60 }, size = [640, 400], C = camOf({ ...cam, size });
    const shot = async (set, views = [cam], sz = size) => { const r = await e.run('model_preview', { name: 'bx', renderer: 'three', look: 'bay', env: { contrast: 2.2 }, light: KEY, set, views, size: sz }); return { r, img: decodePNG(Buffer.from(r.image)) }; };
    const a = await shot(SETX(FIX)), b = await shot(SETX(FIX.filter((f) => f.kind !== 'light_strip')));
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'check3-fixtures-key.png'), Buffer.from(a.r.image)); }
    assert.match(a.r.set, /8 wall fixtures/);
    assert.match(a.r.key_sun ?? '', /one shadow direction/, JSON.stringify(a.r.key_sun));
    assert.match(a.r.light, /key directional az 40 el 40 #\w+ x3 shadow 0\.9/);
    assert.equal(a.r.glare_warning, undefined, a.r.glare_warning);
    const at = (img, q) => { const [x, y] = C.project(q); return L3(img, x, y); };
    const near = [[0, 2.0, -3.98], [1.3, 2.4, -3.98], [-1.3, 2.4, -3.98]];
    const lift = near.map((q) => at(a.img, q) - at(b.img, q));
    console.log(`INT8 check 3: strip lifts the wall by ${lift.map((v) => v.toFixed(1)).join(' / ')} levels`);
    for (const v of lift) assert.ok(v > 8, `wall lift ${lift.map((x) => x.toFixed(1))}`);
    const v = { yaw: 30, pitch: 20 };
    const f1 = (await shot(SETX([]), [v], 256)).img, f2 = await shot(SETX(FIX), [v], 256);
    assert.equal(f2.r.glare_warning, undefined, f2.r.glare_warning);
    let diff = 0, n = 0;
    for (let y = 96; y < 160; y++) for (let x = 96; x < 160; x++) { const i = (y * 256 + x) * 4; diff += Math.abs(lum(f1.data, i) - lum(f2.img.data, i)); n++; }
    console.log(`INT8 check 3: model area changes by ${(diff / n).toFixed(2)} levels with fixtures`);
    assert.ok(diff / n < 6, `model area changes by ${(diff / n).toFixed(2)} levels with fixtures`);
  });
});

// ---- 4. X11 glare warning with X9 shadow strength lights and the X4 pool light ---------------------------------------
test('4: glare: a shadow-strength key and a pool light do not warn; uncapped point lights near the face still warn under the same key (three.js)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'pb', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.3, 0], size: [1, 0.6, 0.6] }, material: { color: '#e8dcc4', metal: 0.1, rough: 0.35 } }] } });
    const cam = { pos: [0.5, 0.7, 2], look: [0, 0.3, 0], fov: 40 }, size = [480, 320];
    const shot = (light) => e.run('model_preview', { name: 'pb', renderer: 'three', look: 'showroom', set: false, light, views: [cam], size });
    const key = { name: 'key', kind: 'directional', azimuth: 30, elevation: 40, intensity: 3, shadow: { strength: 0.5, soft: 2 } };
    const a = await shot([key]);
    assert.equal(a.glare_warning, undefined, a.glare_warning);
    assert.match(a.key_sun ?? '', /one shadow direction/);
    const b = await shot([key, { name: 'q', kind: 'pool', at: [0, 0.5, 0.9], intensity: 2 }]);
    assert.equal(b.glare_warning, undefined, b.glare_warning);
    assert.match(b.light, /q pool at \[0, 0\.5, 0\.9\] m/);
    const three = [0, 1, 2].map((i) => ({ name: `p${i}`, kind: 'point', at: [-0.3 + i * 0.3, 0.4, 0.62], intensity: 1.2, color: '#fff2dd', peak: false }));
    const c = await shot([key, ...three]);
    console.log(`INT8 check 4: key+pool warning ${b.glare_warning ?? 'none'}; key+3 uncapped points: ${c.glare_warning}`);
    assert.match(c.glare_warning ?? '', /clip to white; brightest light "p[012]" \(point, 0\.\d+ m away\)/);
    // a hot pool (no inverse-square falloff, so it floods the face) is named as a pool
    const d = await shot([{ name: 'hot', kind: 'pool', at: [0, 0.35, 0.5], intensity: 40, range: 1 }]);
    console.log(`INT8 check 4: hot pool: ${d.glare_warning ?? 'none'}`);
    if (d.glare_warning) assert.match(d.glare_warning, /"hot" \(pool/);
  });
});

// ==== X10 (compact replies, read_from / angle, set.floor, store-time build check, rods in form) with X7 / X8 / X9 / X11 ====
const GRIP = [[0, 0], [0.035, 0.004], [0.05, -0.06], [0.042, -0.12], [0.012, -0.125], [-0.004, -0.06]];   // a made-up handle side outline [z, y]
function x10Form() {
  const f = block({ color: '#9aa0a6' });
  f.points = { ...f.points, r0: [-1, 1.3, 1.5], r1: [1, 1.3, 1.5] };
  f.masses[0].wear = { grime: { style: 'patchy', amount: 0.5 }, streaks: 0.3, seed: 1 };
  f.masses.push(
    { id: 'grip', sculpt: { outline: GRIP.map(([z, y]) => [z + 1, y + 2]), width: 0.03, crown: 0.4, facets: 2 } },
    { id: 'tag', box: { at: [0, 1.6, -1], size: [0.3, 0.3, 0.3] }, material: { color: '#c04040' } },
    { id: 'hose', rod: { from: 'r0', to: 'r1', r: 0.03, sag: 0.1 } },
  );
  return f;
}
test('X10 a: the compact form reply keeps X7 / X8 / X5 per-mass fields on a changed or problem mass; reply:"full" has them all', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'f', form: x10Form() });
  const tr = e.run('model_form', { name: 'f', trace: { cam: 'ref', mass: 'body', polys: [{ id: 'deck', pts: DECK.map(tpx) }] } });
  assert.deepEqual(tr.trace.ids, ['body.deck']);
  // body: a grille on the traced deck and a top-view cut that misses (skin_warnings); tag: a trench that is clamped
  const p1 = e.run('model_form', { name: 'f', patch: { masses: { body: { detail: [{ skin: 'body.deck', op: 'cut', inset: 0.12, slats: { n: 6 }, sink: 0.1 }, { skin: { view: 'top', pts: [[5, 5], [6, 5], [6, 6], [5, 6]] }, op: 'cut' }] }, tag: { detail: [{ trench: ['tag.box0_top'], d: 0.5, w: 0.2 }] } } } });
  const body = p1.masses.find((m) => m.mass === 'body'), tag = p1.masses.find((m) => m.mass === 'tag');
  assert.deepEqual(body.skin, ['body.deck: cut placed 1 of 1', 'top: cut placed 0 of 1']);
  assert.ok(body.skin_warnings && body.traced && body.wear_drawn, JSON.stringify(body));
  assert.ok(tag.trench_fixed, JSON.stringify(tag));
  assert.deepEqual(p1.masses_rest.ids, ['grip', 'hose']);
  // a later patch of tag only: body stays listed (its skin detail has a problem), with its X7 / X8 / X5 fields
  const p2 = e.run('model_form', { name: 'f', patch: { masses: { tag: { material: { color: '#40c040' } } } } });
  const b2 = p2.masses.find((m) => m.mass === 'body');
  assert.ok(b2 && b2.skin_warnings && b2.traced && b2.skin && b2.wear_drawn, `problem mass listed: ${JSON.stringify(p2.masses.map((m) => m.mass))}`);
  assert.ok(p2.masses.find((m) => m.mass === 'tag').trench_fixed);
  // a patch of the hose only: tag (a clamped trench, unchanged) is named in masses_rest.notices
  const p3 = e.run('model_form', { name: 'f', patch: { masses: { hose: { rod: { from: 'r0', to: 'r1', r: 0.04, sag: 0.1 } } } } });
  assert.deepEqual(p3.masses_rest.notices, ['tag'], JSON.stringify(p3.masses_rest));
  // reply:"full": every mass with its fields (X8 sculpted, X10 rod)
  const full = e.run('model_form', { name: 'f', patch: { masses: { tag: { material: { color: '#4040c0' } } } }, reply: 'full' });
  const by = Object.fromEntries(full.masses.map((m) => [m.mass, m]));
  assert.ok(by.body.skin && by.body.skin_warnings && by.body.traced && by.body.wear_drawn);
  assert.ok(by.grip.sculpted, JSON.stringify(by.grip));
  assert.ok(by.tag.trench_fixed);
  assert.equal(by.hose.rod, true);
  assert.equal(full.masses_rest, undefined);
});

test('X10 b: angle and read_from on X11 badges, sans text, stamps and barcodes', () => {
  const span = (m) => { const B = marksBounds([m]); return [+(B[2] - B[0]).toFixed(3), +(B[3] - B[1]).toFixed(3)]; };
  const badge = { badge: 'rect', at: [1, 1], size: [2, 0.5], text: 'AB', border: { w: 0.05, hazard: true } };
  assert.deepEqual(span({ ...badge, angle: 90 }), span(badge).reverse(), 'a badge turns as one piece (its text with it)');
  const B90 = marksBounds([{ ...badge, angle: 90 }]);
  assert.ok(Math.abs((B90[0] + B90[2]) / 2 - 1) < 1e-6 && Math.abs((B90[1] + B90[3]) / 2 - 1) < 1e-6, 'about its at');
  const stamp = { stamp: { pts: [[0, 0], [10, 0], [5, 10]] }, at: [0, 0], size: 0.1, count: 4, gap: 0.05 };
  assert.deepEqual(span({ ...stamp, angle: 90 }), span(stamp).reverse(), 'a stamp row turns');
  const bar = { barcode: 7, box: [0, 0, 0.4, 0.1] };
  assert.deepEqual(span({ ...bar, angle: 90 }), span(bar).reverse(), 'a barcode turns');
  const txt = { text: 'AB7', at: [0, 0], h: 0.1, font: 'sans' };
  assert.deepEqual(span({ ...txt, angle: 90 }), span(txt).reverse(), 'sans text turns');
  // read from behind on a "v" sheet: the vector font mirrors in u and v like the cell font
  const L0 = markLoops({ ...txt, text: 'F' }).loops, L1 = markLoops({ ...txt, text: 'F', _flip: 'uv' }).loops;
  assert.deepEqual(L1.map((P) => P.map(([u, v]) => [+(-u).toFixed(9), +(-v).toFixed(9)])), L0.map((P) => P.map(([u, v]) => [+u.toFixed(9), +v.toFixed(9)])));
  // cloth: read_from on a badge and on sans text changes what is drawn; both build
  const e = new Engine({ home: tmp() });
  const cl = (rf) => ({ type: 'cloth', size: [1.2, 0.8], facet: 0.1, marks: [{ ...badge, at: [0, 0.15], size: [0.6, 0.2], ...(rf ? { read_from: rf } : {}) }, { text: 'PAD 7', at: [0, -0.15], h: 0.12, font: 'sans', color: '#f0f0f0', ...(rf ? { read_from: rf } : {}) }, { ...stamp, at: [0.4, -0.3], angle: 30 }] });
  const img = (name, rf) => { e.run('model_create', { name, style: 'smooth', unwrap: false, parts: [cl(rf)] }); return decodePNG(Buffer.from(e.run('model_preview', { name, renderer: 'software', views: [{ yaw: 0, pitch: 89 }], size: 256 }).image)); };
  const d = diffStats(img('c0', null), img('c1', '-z'));
  console.log(`INT8 X10 b: read_from "-z" on cloth badge + sans text changes ${(d.share * 100).toFixed(2)} % of pixels`);
  assert.ok(d.share > 0.002, `read_from turned the letters: ${(d.share * 100).toFixed(3)} %`);
});

test('X10 d: the store-time build check accepts X11 mark kinds and a blueprint with an X8 sculpted side path', () => {
  const e = new Engine({ home: tmp() });
  const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const MK = [{ text: 'A1', at: [0, 0.03], h: 0.04, font: 'sans' }, { badge: 'arrow', at: [0, -0.03], size: [0.16, 0.04], text: 'UP', angle: 10 }, { stamp: { pts: [[0, 0], [1, 0], [0.5, 1]] }, at: [0.1, 0], size: 0.02, count: 3 }, { barcode: 3, box: [-0.1, -0.08, 0, -0.06] }];
  const bp = (extra = []) => ({ units: 'm', views: { side: { paths: [
    { id: 'grip', pts: GRIP, depth: [-0.016, 0.016] },
    { id: 'plate', pts: sq(-0.2, 0.05, 0.2, 0.25), x: [0.01, 0.02] },
    { id: 'tx', op: 'decal', pts: sq(-0.18, 0.06, 0.18, 0.24), fill: false, text: 'AB', font: 'sans', host: 'plate', marks: MK }, ...extra,
  ] } } });
  const r = e.run('model_blueprint', { name: 'g', blueprint: bp() });
  assert.ok(!JSON.stringify(r).includes('build_layers stops here'), JSON.stringify(r).slice(0, 400));
  const s = e.run('model_form', { name: 'g', to_form: { part: 'grip', style: 'sculpt', crown: 0.5, facets: 3 } });
  assert.equal(s.to_form.mass, 'grip_sculpt');
  const r2 = e.run('model_blueprint', { name: 'g', blueprint: bp([{ id: 'tx2', op: 'decal', pts: sq(-0.1, 0.07, 0.1, 0.12), fill: false, host: 'plate', marks: [{ badge: 'chamfer', at: [0, 0], size: [0.15, 0.04], text: 'B2' }] }]) });
  assert.ok(!JSON.stringify(r2).includes('the build refuses it'), JSON.stringify(r2).slice(0, 400));
});

test('X10 e: a rod mass inside a form is in X8 visible (covers and is covered)', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'f', form: x10Form() });
  const v = e.run('model_form', { name: 'f', visible: { cam: 'ref' } }).visible;
  const hose = v.masses.find((m) => m.mass === 'hose');
  console.log(`INT8 X10 e: visible ${JSON.stringify(v.masses.map((m) => [m.mass, m.visible]))}`);
  assert.ok(hose && hose.px > 100 && hose.visible > 0.5, JSON.stringify(v.masses));
  // buried in the deck it is reported as hidden behind the body
  const f2 = x10Form(); f2.points.r0 = [-1, 0.9, 1.5]; f2.points.r1 = [1, 0.9, 1.5];
  e.run('model_form', { name: 'f2', form: f2 });
  const h2 = e.run('model_form', { name: 'f2', visible: { cam: 'ref' } }).visible.masses.find((m) => m.mass === 'hose');
  assert.ok(h2.visible < 0.1 && h2.covered_by[0].mass === 'body', JSON.stringify(h2));
});

test('X10 c + e (three.js): set.floor with X11 fixtures, insets and a cloth ground; a rod mass casts the X9 key shadow', { skip: skipB || false, timeout: 400_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    // c: a box floating 1 m up; floor "y0" puts the floor, walls, fixtures and cloth at world y 0
    e.run('model_form', { name: 'hv', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 1.4, 0], size: [1, 0.8, 0.8] }, material: { color: '#8c9096' } }] } });
    const set = (floor) => ({ ...SETX(FIX), insets: 0.6, bolts: 2, cloth: { size: [2, 1.5], facet: 0.15, fold: 0.03 }, ...(floor ? { floor } : {}) });
    assert.equal(resolveSet(set('y0')).floor, 0);
    const a = await e.run('model_preview', { name: 'hv', renderer: 'three', look: 'bay', light: KEY, set: set('y0'), views: [{ yaw: 30, pitch: 20 }], size: 256 });
    assert.match(a.set, /floor at y 0 m, radius [\d.]+ m, \d+ markings, 2 walls, 8 wall fixtures, a cloth ground of \d+ facets/);
    assert.equal(a.floor, 'set.floor y0');
    const b = await e.run('model_preview', { name: 'hv', renderer: 'three', look: 'bay', light: KEY, set: set(null), views: [{ yaw: 30, pitch: 20 }], size: 256 });
    assert.match(b.set, /floor at y (1|0\.99\d*) m.*8 wall fixtures, a cloth ground of \d+ facets/);
    // e: a cable 0.6 m over a slab, key from +x at 45 deg: its shadow falls 0.6 m toward -x
    const slab = (rod) => ({ mirror: false, points: { r0: [0, 0.7, -1], r1: [0, 0.7, 1] }, masses: [{ id: 's', box: { at: [0, 0.05, 0], size: [3, 0.1, 3] }, material: { color: '#b0b4b8' } }, ...(rod ? [{ id: 'hose', rod: { from: 'r0', to: 'r1', r: 0.04 } }] : [])] });
    e.run('model_form', { name: 'k1', form: slab(true) }); e.run('model_form', { name: 'k0', form: slab(false) });
    const cam = { pos: [0, 6, 0.01], look: [0, 0, 0], fov: 40 }, size = [320, 320], C = camOf({ ...cam, size });
    const light = [{ name: 'key', kind: 'directional', azimuth: 90, elevation: 45, intensity: 3, shadow: { strength: 1 } }];
    const shot = async (name) => decodePNG(Buffer.from((await e.run('model_preview', { name, renderer: 'three', look: 'studio', set: false, light, views: [cam], size })).image));
    const I1 = await shot('k1'), I0 = await shot('k0');
    const line = (img) => [-0.6, -0.3, 0, 0.3, 0.6].map((z) => { const [x, y] = C.project([-0.6, 0.1, z]); return L3(img, x, y); });
    const s1 = line(I1), s0 = line(I0);
    console.log(`INT8 X10 e: slab under the cable's shadow ${s1.map((v) => v.toFixed(0)).join(' ')} vs no cable ${s0.map((v) => v.toFixed(0)).join(' ')}`);
    assert.ok(s1.every((v, i) => v < s0[i] - 15), 'the cable casts a shadow on the slab');
  });
});
