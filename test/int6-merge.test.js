// INT6: X5 (form surface, mirror plane, defs / use, look match, neutral shading) merged over X4 (cloth, stepped marks,
// drawn ridges, pool light) and X6 (ground parts, hide / only, to_form with cuts, edge_highlight, dark materials).
// Neutral made-up shapes only: slabs, blocks, plates, bars on a card, a sheet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG, encodePNG } from '../src/png.js';
import { buildForm } from '../src/model/form.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { filterDef } from '../src/model/partfilter.js';
import { camOf } from '../src/model/formcam.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-int6-'));
const EV = process.env.INT6_EVIDENCE || null;   // a folder: smoke renders are written there to look at
const R = (x0, y0, x1, y1) => [[x1, y1], [x0, y1], [x0, y0], [x1, y0]];
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
/** Mean local standard deviation (5 x 5 windows) of luminance over a pixel box. */
function localStd(img, x0, y0, x1, y1) {
  let s = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let a = 0, a2 = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const l = lum(img.data, ((y + dy) * img.width + x + dx) * 4); a += l; a2 += l * l; }
    s += Math.sqrt(Math.max(0, a2 / 25 - (a / 25) ** 2)); n++;
  }
  return s / n;
}
const GRIME = { lib: 'satin_white', grime: 1, scuffs: 0.5, scale: 0.5 };
const CLEAN = { lib: 'satin_white', grime: 0, scuffs: 0, edges: 0, cavity: 0 };
const shot = (e, name, view) => decodePNG(Buffer.from(e.run('model_preview', { name, renderer: 'software', views: [view], size: 192 }).image));

// ---- 1. X5 wear on form faces after X4 and X6 edits --------------------------------------------------------------
test('1: wear renders on a slab after an X4 add_ridge drawn in a view; wear_drawn counts the split faces', () => {
  const run = (mat) => {
    const e = new Engine({ home: tmp() });
    const r0 = e.run('model_form', { name: 'rb', form: { masses: [{ id: 'blk', box: { at: [0, 0.15, 0], size: [2, 0.3, 2] }, material: mat }] } });
    const r = e.run('model_form', { name: 'rb', edit: { op: 'add_ridge', view: 'top', pts: [[-0.9, -0.5], [0, 0.4], [0.9, -0.5]] } });
    return { r0, r, img: shot(e, 'rb', { yaw: 20, pitch: 50 }) };
  };
  const c = run(CLEAN), d = run(GRIME), m = d.r.masses[0];
  assert.equal(d.r.drawn[0].points.length, 3);
  assert.ok(m.faces > d.r0.masses[0].faces, `the ridge split faces: ${d.r0.masses[0].faces} -> ${m.faces}`);
  const g = /grime 1 on (\d+) faces/.exec(m.wear_drawn), ed = /edges [\d.]+ on (\d+) faces/.exec(m.wear_drawn);
  assert.ok(g && ed && Number(g[1]) + Number(ed[1]) === m.faces, `every face carries a wear texture: ${m.wear_drawn} (${m.faces} faces)`);
  assert.match(m.wear_drawn, /0\.5 m tiles/);
  assert.ok(!(m.surface_warnings || []).some((w) => /tiled at the wrong size/.test(w)), JSON.stringify(m.surface_warnings));
  const a = localStd(c.img, 66, 66, 126, 94), b = localStd(d.img, 66, 66, 126, 94);
  assert.ok(b > a + 1.5 && b > 2 * a, `grime mottles the ridged top: local std ${a.toFixed(2)} clean -> ${b.toFixed(2)}`);
});

test('1: wear renders on a mass made by X6 to_form with a carried cut; wear_drawn reports the real tile size', () => {
  const run = (mat) => {
    const e = new Engine({ home: tmp() });
    e.run('model_blueprint', { name: 'tf', sheet: false, blueprint: { units: 'm', views: { side: { paths: [
      { id: 'body', pts: R(-0.25, -0.04, 0.2, 0.06), x: [-0.02, 0.02] },
      { id: 'grip', pts: R(-0.1, -0.16, -0.04, -0.03), x: [-0.015, 0.015] },
      { id: 'hole', op: 'cut', pts: R(-0.08, -0.12, -0.06, -0.08), x: [-0.03, 0.03] },
    ] } } } });
    e.run('model_build_layers', { name: 'tf' });
    const c = e.run('model_form', { name: 'tf', to_form: { part: 'grip', facets: 80, as: 'grip_f' } });
    const r = e.run('model_form', { name: 'tf', patch: { masses: { grip_f: { material: mat } } } });
    return { c, r, img: shot(e, 'tf', { pos: [0.35, -0.08, -0.07], look: [0, -0.095, -0.07], fov: 30 }) };
  };
  const c = run(CLEAN), d = run(GRIME), m = d.r.masses.find((x) => x.mass === 'grip_f');
  assert.equal(d.c.to_form.cuts_carried, 1);
  assert.match(m.wear_drawn, /grime 1 on [1-9]\d* faces/, m.wear_drawn);
  // a small part on a weapon-scale model: the grime texture is capped at 512 px, so the reply states the tile it got
  assert.match(m.wear_drawn, /[\d.]+ m tiles/);
  assert.ok(!(m.surface_warnings || []).some((w) => /tiled at the wrong size/.test(w)), JSON.stringify(m.surface_warnings));
  // the strip of the grip left of the carried hole
  const a = localStd(c.img, 76, 60, 88, 170), b = localStd(d.img, 76, 60, 88, 170);
  assert.ok(b > a + 0.8 && b > 2 * a, `grime mottles the converted grip: local std ${a.toFixed(2)} clean -> ${b.toFixed(2)}`);
});

const PLATE = { p0: [0, 0, 0], p1: [4, 0, 0], p2: [4, 0, 2], p3: [0, 0, 2], q0: [0, -0.3, 0], q1: [4, -0.3, 0], q2: [4, -0.3, 2], q3: [0, -0.3, 2] };
const PLATEF = [{ pts: ['p0', 'p1', 'p2', 'p3'], id: 'deck' }, ['q3', 'q2', 'q1', 'q0'], ['p0', 'q0', 'q1', 'p1'], ['p1', 'q1', 'q2', 'p2'], ['p2', 'q2', 'q3', 'p3'], ['p3', 'q3', 'q0', 'p0']];
test('1: a faceted face takes an X4 stepped mark by its X5 ids ("deck" across the facets, "deck.2" one facet)', () => {
  const e = new Engine({ home: tmp() });
  const facet = { size: 0.5, seed: 3, bump: 0.02 };
  const decals = [
    { face: 'deck', size: [1.6, 0.6], text: 'AB', style: 'stepped', cell: 0.04, marks: [{ frame: [-0.75, -0.27, 0.75, 0.27], w: 0.05, cut: 0.08 }] },
    { face: 'deck.2', size: [0.2, 0.2], style: 'stepped', cell: 0.02, marks: [{ pts: [[-0.08, -0.08], [0.08, -0.08], [0, 0.08]] }] },
  ];
  const r = e.run('model_form', { name: 'fp', form: { points: PLATE, masses: [{ id: 'pl', faces: PLATEF, facet, decals }] } });
  assert.equal(r.masses[0].closed, true);
  const { mesh } = buildModel(modelDefs(e).get('fp'), { tex: texResolver(e), getModel: (n) => modelDefs(e).get(n) });
  const dec = [...mesh.groups.entries()].filter(([k]) => /^bpd:/.test(String(k)));
  assert.equal(dec.length, 2, 'one decal per face id');
  assert.ok(dec.every(([k]) => String(k).includes('"multi"')), 'both are stepped (cell-grid loops)');
  const k = 32;   // internal units per metre
  const b = buildForm({ points: PLATE, masses: [{ id: 'pl', faces: PLATEF, facet }] });
  const deck = b.masses[0].polys.filter((p) => p.of === 'deck');
  const top = Math.max(...deck.flatMap((p) => p.ids.map((id) => b.P.get(id)[1])));
  const ys = (g) => { const v = []; for (let i = 1; i < g.pos.length; i += 3) v.push(g.pos[i] / k); return v; };
  const whole = dec.find(([, g]) => ys(g).every((y) => Math.abs(y - ys(g)[0]) < 1e-9))[1];
  assert.ok(Math.min(...ys(whole)) > top, `the decal across the facets lies over the highest facet (${Math.min(...ys(whole)).toFixed(4)} > ${top.toFixed(4)} m)`);
  // the one-facet decal lies on that facet's plane (lifted 0.6 mm)
  const f2 = deck.find((p) => p.k === 2).ids.map((id) => b.P.get(id)), one = dec.find(([, g]) => g !== whole)[1];
  const u = f2[1].map((v, i) => v - f2[0][i]), w = f2[2].map((v, i) => v - f2[0][i]);
  let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const L = Math.hypot(...n); n = n.map((x) => x / L);
  for (let i = 0; i < one.pos.length; i += 3) { const d = Math.abs((one.pos[i] / k - f2[0][0]) * n[0] + (one.pos[i + 1] / k - f2[0][1]) * n[1] + (one.pos[i + 2] / k - f2[0][2]) * n[2]); assert.ok(d < 0.002, `on the facet plane: ${d.toFixed(5)} m off`); }
});

// ---- 4. X5 mirror welding and defs / use beside an X4 cloth path; X6 hide of mirrored masses -------------------------
const SEAT = { a: [-1, 0, -1], b: [1, 0, -1], c: [1, 0, 1], d: [-1, 0, 1], e: [-1, 0.5, -1], f: [1, 0.5, -1], g: [1, 0.5, 1], h: [-1, 0.5, 1] };
const SEATF = [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h'], ['a', 'b', 'f', 'e'], ['b', 'c', 'g', 'f'], ['c', 'd', 'h', 'g'], ['d', 'a', 'e', 'h']];
test('4: a mirrored form with welded points and def copies on a model with a cloth path; hide removes a copy on both sides', () => {
  const e = new Engine({ home: tmp() });
  const st = e.run('model_blueprint', { name: 'mw', sheet: false, blueprint: { units: 'm', views: { side: { paths: [
    { id: 'mat', pts: R(-1.6, -0.2, 1.6, 0.9), x: [-1.31, -1.29], material: '#a0302a', ground: true, cloth: { facet: 0.2, fold: 0.02, seed: 2, marks: [{ text: 'Z4', at: [0.4, 0.3], h: 0.3 }], mark_style: 'stepped', mark_cell: 0.05 } },
  ] } } } });
  assert.equal(st.stored, true, JSON.stringify(st.problems));
  e.run('model_build_layers', { name: 'mw' });
  const form = {
    mirror: 'x', points: { ...SEAT, a: [-1.0004, 0, -1] },   // a hand-typed -x point 0.4 mm off its mirror
    defs: { slot: { masses: [{ id: 's', box: { at: [0, 0, 0], size: [0.16, 0.08, 0.4] } }] } },
    masses: [{ id: 'hull', faces: SEATF }, { use: 'slot', id: 'sl1', at: [0.6, 0.55, 0.3], rotate: [0, 25, 0] }],
  };
  const r = e.run('model_form', { name: 'mw', form });
  const hull = r.masses.find((m) => m.mass === 'hull'), sl = r.masses.find((m) => m.mass === 'sl1');
  assert.equal(hull.closed, true, JSON.stringify(hull));
  assert.ok(sl && sl.closed && sl.faces === 12, `the def copy and its mirror twin, closed: ${JSON.stringify(sl)}`);
  assert.ok((r.point_warnings || []).some((w) => /"a" moved 0.4 mm onto the exact mirror/.test(w)), JSON.stringify(r.point_warnings));
  const def = modelDefs(e).get('mw');
  assert.ok(def.parts.some((p) => p.id === 'bp:mat') && def.parts.some((p) => p.type === 'form'), 'cloth part and form part side by side');
  const opts = { tex: texResolver(e), getModel: (n) => modelDefs(e).get(n) };
  const tris = (d) => { let t = 0; for (const g of buildModel(d, opts).mesh.groups.values()) t += g.idx.length / 3; return t; };
  const all = tris(def);
  const noSlot = filterDef(def, { hide: ['sl1'] });
  const noMat = filterDef(def, { hide: ['mat'] });
  assert.ok(noSlot.def.blueprint.form.masses.find((m) => m.id === 'sl1').hidden, 'the use is hidden (its copies follow)');
  assert.equal(all - tris(noSlot.def), 24, 'both mirror sides of the copy (12 faces, 24 triangles) are gone');
  assert.ok(all - tris(noMat.def) > 50, 'hiding the cloth by its path id drops the sheet');
  const left = buildForm(noSlot.def.blueprint.form).masses.filter((m) => !m.hidden).map((m) => m.id);
  assert.deepEqual(left, ['hull']);
  assert.throws(() => filterDef(def, { hide: ['nope'] }), /not a part of "mw"/);
});

// ---- the three.js preview (skips only when no browser is installed) ------------------------------------------------
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { if (e instanceof PreviewError && e.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${e.message}`; else throw e; }
  await s.close();
}
after(() => closePreview());
const withService = async (fn) => { const s = new RenderService(); const old = setPreviewService(s); try { return await fn(); } finally { setPreviewService(old); await s.close(); } };

// ---- 2. neutral fill (X5) + edge_highlight and darker gunmetal (X6) under showroom ---------------------------------
test('2: a dark gunmetal bevelled bar with edge_highlight on a mid-grey card (showroom): face above black, bright chamfer, neutral shadow', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_blueprint', { name: 'gb', sheet: false, blueprint: { units: 'm', materials: { card: { color: '#808080', metal: 0, rough: 0.9 }, gm: { lib: 'gunmetal' } }, views: { side: { paths: [
      { id: 'card', pts: R(-0.28, -0.06, 0.28, 0.2), x: [-0.03, -0.025], material: 'card' },
      { id: 'bar', pts: R(-0.2, 0.04, 0.2, 0.1), x: [-0.02, 0.02], bevel: 0.006, material: 'gm', edge_highlight: 0.45 },
    ] } } } });
    e.run('model_build_layers', { name: 'gb' });
    const cam = { pos: [0.42, 0.3, 0.2], look: [0.0, 0.07, 0], fov: 32 }, size = [640, 420], C = camOf({ ...cam, size });
    const p = await e.run('model_preview', { name: 'gb', renderer: 'three', look: 'showroom', set: false, light: [{ name: 'key', kind: 'directional', azimuth: 70, elevation: 55, intensity: 2.5, color: '#ffffff', shadow: true }], views: [cam], size });
    const img = decodePNG(Buffer.from(p.image));
    const at = (q) => { const [x, y] = C.project(q); const i = (Math.round(y) * img.width + Math.round(x)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
    const L = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const face = at([0.0201, 0.07, 0]), rim = at([0.017, 0.097, 0]), card = at([-0.025, 0.16, 0]);
    // the card below the bar: its darkest visible pixel (not behind the bar from the camera) is the cast shadow
    const hidden = (q) => { const o = cam.pos, d = q.map((v, k) => v - o[k]), lo = [-0.021, 0.039, -0.201], hi = [0.021, 0.101, 0.201]; let t0 = 0, t1 = 1; for (let k = 0; k < 3; k++) { let a = (lo[k] - o[k]) / d[k], b = (hi[k] - o[k]) / d[k]; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); } return t0 <= t1; };
    let sh = null;
    for (let y = -0.04; y < 0.036; y += 0.002) for (let z = -0.15; z < 0.15; z += 0.004) { const q = [-0.025, y, z]; if (hidden(q)) continue; const c = at(q); if (!sh || L(c) < L(sh)) sh = c; }
    if (EV) fs.writeFileSync(path.join(EV, 'interaction2-gunmetal-bar-showroom.png'), encodePNG(img.width, img.height, img.data));
    console.log(`INT6 item 2: face ${L(face).toFixed(1)} chamfer ${L(rim).toFixed(1)} card ${L(card).toFixed(1)} shadow ${L(sh).toFixed(1)} rgb ${sh.join(',')}`);
    assert.ok(L(face) >= 8, `the gunmetal face is not crushed to black: ${L(face).toFixed(1)} / 255`);
    assert.ok(L(face) < L(card) * 0.5, `still dark against the card: face ${L(face).toFixed(1)} card ${L(card).toFixed(1)}`);
    assert.ok(L(rim) > L(face) * 2, `the edge_highlight chamfer reads: ${L(rim).toFixed(1)} vs face ${L(face).toFixed(1)}`);
    assert.ok(L(sh) < L(card) - 5, `a cast shadow on the card: ${L(sh).toFixed(1)} vs ${L(card).toFixed(1)}`);
    assert.ok(sh[2] - sh[0] <= 6, `the shadow is neutral, not blue: rgb ${sh.join(',')}`);
  });
});

// ---- 3. X5 keep-the-better match on X6's saturated red ground sheet -------------------------------------------------
const MAT_PATHS = [
  { id: 'mat', pts: R(-0.5, -0.35, 0.5, 0.35), x: [-0.023, -0.02], material: 'mat', bevel: 0, ground: true },
  { id: 'body', pts: R(-0.25, -0.04, 0.2, 0.06), x: [-0.02, 0.02], material: 'shell' },
  { id: 'grip', pts: R(-0.1, -0.16, -0.04, -0.04), x: [-0.02, 0.015], material: 'shell' },
  { id: 'cube', pts: R(-0.35, 0.12, -0.27, 0.2), x: [-0.02, 0.06], material: 'shell' },
];
test('3: match on a saturated red ground sheet keeps the better of before / after (the shown look never scores worse)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_blueprint', { name: 'mk', sheet: false, blueprint: { units: 'm', views: { side: { paths: MAT_PATHS } }, materials: { mat: { color: '#c02828' }, shell: { color: '#8a8a8a' } } } });
    e.run('model_build_layers', { name: 'mk' });
    const dir = tmp(), v = { name: 'mk', renderer: 'three', look: 'showroom', set: false, views: [{ pos: [0.75, 0.25, 0.35], look: [0, 0, 0], fov: 50, up: [1, 0, 0] }], size: [480, 300] };
    const ref = path.join(dir, 'r70.png');
    fs.writeFileSync(ref, Buffer.from((await e.run('model_preview', { ...v, env: { sun: { azimuth: 70, elevation: 20 }, rim: { intensity: 0 }, softbox: { intensity: 0.2 } } })).image));
    const m = await e.run('model_preview', { ...v, match: ref });
    const lm = m.look_match;
    if (EV) fs.writeFileSync(path.join(EV, 'interaction3-match-red-sheet.png'), Buffer.from(m.image));
    console.log(`INT6 item 3: kept ${lm.kept}, histogram before ${lm.before.histogram} after ${lm.after.histogram}${lm.kept_difference ? ` kept ${lm.kept_difference.histogram}` : ''}`);
    assert.deepEqual(lm.light_estimate.ground_parts, ['mat']);
    const shown = lm.kept_difference ?? lm.after;
    assert.ok(shown.histogram <= lm.before.histogram + 1e-4, `the kept look is no worse than the start: ${JSON.stringify({ kept: lm.kept, before: lm.before.histogram, after: lm.after.histogram, shown: shown.histogram })}`);
    if (lm.kept !== 'after') assert.match(lm.kept_note, /scored worse/);
  });
});
