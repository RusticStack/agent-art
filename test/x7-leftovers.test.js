// X7: the items X4, X5 and X6 left open. Neutral made-up shapes only: boxes, slabs, bars on a card.
// Smoke renders: run with X7_EVIDENCE=docs/plans/evidence/X7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { modelDefs } from '../src/modelops.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x7-'));
const EV = process.env.X7_EVIDENCE || null;
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const soft = (e, name, view, size = 192) => decodePNG(Buffer.from(e.run('model_preview', { name, renderer: 'software', views: [view], size }).image));
/** Pixels in a box with luminance below lo and above hi. */
function tones(img, x0, y0, x1, y1, lo, hi) {
  let dark = 0, light = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const l = lum(img.data, (y * img.width + x) * 4); n++; if (l < lo) dark++; if (l > hi) light++; }
  return { dark: dark / n, light: light / n };
}
const BOX = (detail, extra = {}) => ({ mirror: false, masses: [{ id: 'b', box: { at: [0, 0.15, 0], size: [0.8, 0.3, 0.6] }, material: { color: '#9aa0a6' }, detail, ...extra }] });
const GRILLE = { skin: 'b.box0_top', op: 'cut', inset: 0.05, slats: { n: 6 }, frame: 0.02, sink: 0.04 };
const VENT = { skin: 'b.box0_front', op: 'cut', pts: [[-0.3, -0.04], [0.3, -0.04], [0.3, 0.04], [-0.3, 0.04]], slats: { n: 10, dir: 'v' }, sink: 0.02 };

// ---- 1. hull skin detail aimed at form faces ---------------------------------------------------------------------
test('1: a framed slatted grille on a box top and a vent band along its front, by face id, render as real recesses', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'plain', form: BOX([]) });
  const r = e.run('model_form', { name: 'gr', form: BOX([GRILLE, VENT]) });
  const m = r.masses[0];
  assert.deepEqual(m.skin, ['b.box0_top: cut placed 1 of 1', 'b.box0_front: cut placed 1 of 1']);
  assert.equal(m.skin_warnings, undefined, JSON.stringify(m.skin_warnings));
  const view = { yaw: 30, pitch: 35 };
  const a = soft(e, 'plain', view), b = soft(e, 'gr', view);
  // the top face (centre of the image, upper half) gets dark slots between light slats; the plain top is one tone
  const ta = tones(a, 70, 55, 120, 85, 70, 120), tb = tones(b, 70, 55, 120, 85, 70, 120);
  assert.ok(ta.dark < 0.02, `plain top has no dark slots: ${JSON.stringify(ta)}`);
  assert.ok(tb.dark > 0.05 && tb.light > 0.2, `the grille shows dark slots and lit slats: ${JSON.stringify(tb)}`);
  if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'item1-grille-vent-software.png'), Buffer.from(e.run('model_preview', { name: 'gr', renderer: 'software', views: [view], size: 384 }).image)); }
});

test('1: skin detail by a faceted face id, by a region drawn in a view, through a fitted camera, and on the mirror twin', () => {
  const e = new Engine({ home: tmp() });
  // faceted top: "<id>" names every facet; the detail lies on the source face's plane
  const f = e.run('model_form', { name: 'fa', form: BOX([{ skin: 'b.box0_top', op: 'add', pts: [[-0.2, -0.1], [0.2, -0.1], [0.2, 0.1], [-0.2, 0.1]], gap: 0.01, bevel: 0.005, t: 0.02, steps: [{ inset: 0.03 }] }], { facet: { size: 0.2, faces: ['b.box0_top'] } }) });
  assert.match(f.masses[0].skin[0], /placed 1 of 1/);
  // a region drawn in the top view (u = z, v = x, metres), seen from +y
  const v = e.run('model_form', { name: 'vw', form: BOX([{ skin: { view: 'top', pts: [[-0.2, -0.3], [0.2, -0.3], [0.2, 0.3], [-0.2, 0.3]] }, op: 'cut', glaze: { frame: 0.03 } }]) });
  assert.match(v.masses[0].skin[0], /top: cut placed 1 of 1/);
  // through a fitted camera: pixels resolved to a plane on the mass and stored
  const cam = { pos: [1.2, 1.1, 1.4], look: [0, 0.15, 0], fov: 40, size: [400, 300] }, C = camOf(cam);
  const px = [[-0.25, 0.3, -0.15], [0.25, 0.3, -0.15], [0.25, 0.3, 0.15], [-0.25, 0.3, 0.15]].map((X) => C.project(X).slice(0, 2));
  const c = e.run('model_form', { name: 'cm', form: { ...BOX([{ skin: { cam: 'ref', pts: px }, op: 'cut', slats: { n: 4 } }]), cameras: { ref: cam } } });
  assert.match(c.masses[0].skin[0], /ref: cut placed 1 of 1/);
  const st = modelDefs(e).get('cm').blueprint.form.masses[0].detail[0].skin;
  assert.ok(Math.abs(st.plane.n[1] - 1) < 1e-6 && Math.abs(st.plane.at[1] - 0.3) < 1e-6, `resolved to the top plane: ${JSON.stringify(st.plane)}`);
  assert.ok(st.uv.every((q) => Math.abs(Math.abs(q[0]) - 0.25) < 0.002 && Math.abs(Math.abs(q[1]) - 0.15) < 0.002), `the outline in the plane's frame (metres): ${JSON.stringify(st.uv)}`);
  // a mirrored mass: the detail goes on the face and on its twin
  const mr = e.run('model_form', { name: 'mr', form: { mirror: 'x', masses: [{ id: 'b', box: { at: [0.5, 0.15, 0], size: [0.4, 0.3, 0.6] }, detail: [{ skin: 'b.box0_right', op: 'groove', open: true, pts: [[-0.2, 0], [0.2, 0]], w: 0.02 }] }] } });
  assert.match(mr.masses[0].skin[0], /groove placed 2 of 2/);
  // a bad face id says the closest one
  assert.throws(() => e.run('model_form', { name: 'bad', form: BOX([{ skin: 'b.box0_tpo', op: 'cut' }]) }), /no face "b\.box0_tpo".*did you mean "b\.box0_top"/);
});

// ---- the three.js preview (skips only when no browser is installed) ------------------------------------------------
import { after } from 'node:test';
import { encodePNG } from '../src/png.js';
import { LOOK_NAMES } from '../src/preview3/envpresets.js';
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
const R = (x0, y0, x1, y1) => [[x1, y1], [x0, y1], [x0, y0], [x1, y0]];
const L3 = (img, x, y) => { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += lum(img.data, ((Math.round(y) + dy) * img.width + Math.round(x) + dx) * 4); return s / 9; };

// ---- 2. dark library materials hold detail on lit faces under every look ----------------------------------------
const DARK = ['polymer', 'rubber', 'dark_anodised', 'gunmetal', 'matte_polymer', 'anodised'];
test('2: every dark library material on a mid-grey card, under every look: the lit face holds detail, the chamfer catches a highlight', { skip: skipB || false, timeout: 600_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    const materials = { card: { color: '#808080', metal: 0, rough: 0.9 } };
    const paths = [{ id: 'card', pts: R(-0.28, -0.04, 0.28, 0.72), x: [-0.03, -0.025], material: 'card' }];
    DARK.forEach((m, i) => { materials[`m${i}`] = { lib: m }; paths.push({ id: `bar${i}`, pts: R(-0.2, i * 0.11, 0.2, i * 0.11 + 0.06), x: [-0.02, 0.02], bevel: 0.006, material: `m${i}` }); });
    e.run('model_blueprint', { name: 'dk', sheet: false, blueprint: { units: 'm', materials, views: { side: { paths } } } });
    e.run('model_build_layers', { name: 'dk' });
    const cam = { pos: [1.3, 0.95, 0.35], look: [0, 0.33, 0], fov: 36 }, size = [640, 640], C = camOf({ ...cam, size });
    const rows = [];
    for (const look of LOOK_NAMES) {
      const p = await e.run('model_preview', { name: 'dk', renderer: 'three', look, set: false, light: [{ name: 'key', kind: 'directional', azimuth: 70, elevation: 55, intensity: 2.5, color: '#ffffff' }], views: [cam], size });
      const img = decodePNG(Buffer.from(p.image));
      const at = (q) => { const [x, y] = C.project(q); return L3(img, x, y); };
      const card = at([-0.025, 0.68, 0]);
      DARK.forEach((m, i) => {
        const y0 = i * 0.11, face = at([0.0201, y0 + 0.03, 0.05]), chamfer = Math.max(...[-0.1, 0, 0.1].map((z) => at([0.017, y0 + 0.057, z])));
        rows.push(`${m} ${look}: face ${face.toFixed(1)} chamfer ${chamfer.toFixed(1)} card ${card.toFixed(1)}`);
        assert.ok(face >= 8, `${m} under ${look}: the lit face holds detail (${face.toFixed(1)} / 255, not crushed)`);
        assert.ok(face < card * 0.6, `${m} under ${look}: still dark against the card (${face.toFixed(1)} vs ${card.toFixed(1)})`);
        assert.ok(chamfer > face * 1.3, `${m} under ${look}: the chamfer catches a highlight (${chamfer.toFixed(1)} vs face ${face.toFixed(1)})`);
      });
      if (EV && look === 'showroom') fs.mkdirSync(EV, { recursive: true }), fs.writeFileSync(path.join(EV, 'item2-dark-bars-showroom.png'), encodePNG(img.width, img.height, img.data));
    }
    console.log(`X7 item 2:\n${rows.join('\n')}`);
  });
});

// ---- 3. trench rails visible, valid input never crosses itself ----------------------------------------------------
const TRENCH = (det, at = 'n.box0_right') => ({ mirror: false, masses: [{ id: 'n', box: { at: [0, 0.2, 0], size: [0.6, 0.4, 2] }, material: { color: '#b8bcc0' }, detail: [{ trench: [at], d: 0.14, w: 0.05, ...det }] }] });
test('3: a trench too wide or too deep for its face is clamped (trench_fixed) instead of building crossing faces', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_form', { name: 'tw', form: TRENCH({ w: 0.35, d: 0.5 }, 'n.box0_top'), report: true });
  const m = r.masses[0];
  assert.equal(m.closed, true);
  assert.ok(!m.self_intersections && !(m.fix || []).some((f) => /cross/.test(f)), JSON.stringify(m));
  assert.equal(m.trench_fixed.length, 2, JSON.stringify(m.trench_fixed));
  assert.match(m.trench_fixed[0], /rim w 0\.35 m -> 0\.24 m/);
  assert.match(m.trench_fixed[1], /d 0\.5 m -> 0\.3 m/);
});
test('3: rails inside a trench on a side face stand on its floor and read bright against it; layered plates', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'tr', form: TRENCH({ rails: 2, plates: 2 }) });
    const cam = { pos: [1.6, 0.45, 0.7], look: [0.16, 0.2, 0], fov: 30 }, size = [480, 360], C = camOf({ ...cam, size });
    // from further away and above: each rail's top reads against the floor
    const end = { pos: [2.2, 0.75, 0], look: [0.16, 0.2, 0], fov: 14 }, CE = camOf({ ...end, size });
    const pe = decodePNG(Buffer.from((await e.run('model_preview', { name: 'tr', renderer: 'three', look: 'showroom', views: [end], size })).image));
    const ate = (q) => { const [x, y] = CE.project(q); return L3(pe, x, y); };
    const standing = Math.min(ate([0.222, 0.095, 0]), ate([0.222, 0.305, 0])), between = ate([0.16, 0.2, 0]);
    console.log(`X7 item 3 (far view): rail above the floor ${standing.toFixed(1)}, between the rails ${between.toFixed(1)}`);
    assert.ok(standing > between + 30, `the rails stand on the floor: ${standing.toFixed(1)} vs ${between.toFixed(1)} between them`);
    const p = await e.run('model_preview', { name: 'tr', renderer: 'three', look: 'showroom', views: [cam], size });
    const img = decodePNG(Buffer.from(p.image));
    const at = (q) => { const [x, y] = C.project(q); return L3(img, x, y); };
    // floor at x 0.16 (0.3 - 0.14), rails at y 0.2 -/+ 0.105, 0.0627 m tall
    const floor = at([0.16, 0.2, 0.1]), rail = Math.max(at([0.222, 0.095, 0.1]), at([0.222, 0.305, 0.1]));
    console.log(`X7 item 3: floor ${floor.toFixed(1)} rail ${rail.toFixed(1)}`);
    assert.ok(rail > floor + 50, `the rails read against the dark floor: rail ${rail.toFixed(1)} floor ${floor.toFixed(1)}`);
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'item3-trench-rails-side.png'), encodePNG(img.width, img.height, img.data)); }
  });
});

// ---- 4. staged recesses read at viewing distance ------------------------------------------------------------------
test('4: staged:true takes stage depths scaled to the part and a darker floor; the recess reads at viewing distance', async () => {
  const shot = async (staged) => {
    const e = new Engine({ home: tmp() });
    e.run('model_blueprint', { name: 'st', sheet: false, blueprint: { units: 'm', materials: { shell: { color: '#8a9096' } }, views: { side: { paths: [{ id: 'slab', pts: [[0.2, 0.1], [-0.2, 0.1], [-0.2, -0.1], [0.2, -0.1]], x: [-0.02, 0.02], material: 'shell', staged }] } } } });
    const b = e.run('model_build_layers', { name: 'st' });
    const cam = { pos: [0.9, 0.25, 0.3], look: [0, 0, 0], fov: 30 }, size = 240, C = camOf({ ...cam, size: [size, size] });
    const img = decodePNG(Buffer.from((await e.run('model_preview', { name: 'st', renderer: 'software', views: [cam], size })).image));
    const at = (q) => { const [x, y] = C.project(q); return L3(img, x, y); };
    return { b, img, face: at([0.0201, 0.0, 0.185]), floor: at([0.006, 0, 0]) };
  };
  // the same two stages written by hand (no tone): the floor is parallel to the face and reads in its tone
  const hand = await shot({ steps: [{ inset: 0.02, depth: 0.0072 }, { inset: 0.02, depth: 0.0072 }] });
  const auto = await shot(true);
  console.log(`X7 item 4: hand steps face ${hand.face.toFixed(1)} floor ${hand.floor.toFixed(1)}; staged:true face ${auto.face.toFixed(1)} floor ${auto.floor.toFixed(1)}`);
  assert.ok(Math.abs(hand.face - hand.floor) < 8, `without a tone the floor reads as the face: ${hand.face.toFixed(1)} vs ${hand.floor.toFixed(1)}`);
  assert.ok(auto.face - auto.floor > 20, `staged:true: the floor is darker than the face: ${auto.face.toFixed(1)} vs ${auto.floor.toFixed(1)}`);
  if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'item4-staged-default-software.png'), encodePNG(auto.img.width, auto.img.height, auto.img.data)); }
  const e = new Engine({ home: tmp() });
  let msg; try { msg = JSON.stringify(e.run('model_blueprint', { name: 'sb', sheet: false, blueprint: { units: 'm', views: { side: { paths: [{ id: 'slab', pts: [[0.2, 0.1], [-0.2, 0.1], [-0.2, -0.1], [0.2, -0.1]], x: [-0.02, 0.02], staged: { tone: 2 } }] } } } })); } catch (err) { msg = err.message; }
  assert.match(msg, /tone\?:0\.\.1/);
});

// ---- 6. turntable round a camera; sheet size error ----------------------------------------------------------------
test('6: a turntable round a camera whose look point is off the model orbits the model (it stays in every cell)', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'tt', form: { mirror: false, masses: [{ id: 'b', box: { at: [2, 0.5, 0], size: [1, 1, 2] } }] } });
  const r = e.run('model_preview', { name: 'tt', renderer: 'software', views: 'turntable:4', view: { pos: [2, 1.5, 7], look: [0.3, 0.5, 0], fov: 40 }, size: 96 });
  const px = r.views.map((v) => v.pixels);
  // centred on the model: opposite cells see it at the same distance (same size); round the look point they did not
  assert.ok(Math.min(...px) > 150, JSON.stringify(r.views));
  for (const [i, j] of [[0, 2], [1, 3]]) assert.ok(Math.abs(px[i] - px[j]) <= 0.1 * Math.max(px[i], px[j]), `cells ${i} and ${j} see the model the same size: ${JSON.stringify(r.views)}`);
});
test('6: a sheet too big says the cell size that fits (size is per cell)', async () => {
  const { packImages } = await import('../src/sheet.js');
  const img = { width: 1600, height: 1600, data: new Uint8ClampedArray(4) };
  let msg; try { packImages(Array.from({ length: 8 }, () => ({ img, label: 'x' })), { columns: 3 }); } catch (err) { msg = err.message; }
  assert.match(msg, /^Sheet would be \d+x\d+ \(8 cells of 1600x1600 px in 3 columns; the limit is \d+ px\); cells of (\d+)x\1 px fit \(size \1 or less: size is per cell\)/);
  const fit = Number(/\); cells of (\d+)x/.exec(msg)[1]);
  const small = { width: fit, height: fit, data: new Uint8ClampedArray(fit * fit * 4) };
  assert.doesNotThrow(() => packImages(Array.from({ length: 8 }, () => ({ img: small, label: 'x' })), { columns: 3 }), 'the stated size fits');
});
test('6: a turntable cell whose camera stands behind a set wall hides that wall (the model shows)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'tw', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.5, 0], size: [1, 1, 1] }, material: { color: '#c8ccd0' } }] } });
    const r = await e.run('model_preview', { name: 'tw', renderer: 'three', views: 'turntable:4', view: { pos: [0, 1.6, 4.5], look: [0, 0.5, 0], fov: 40 }, look: 'bay', set: { kind: 'hangar_floor', walls: { sides: ['back'], distance: 2.5 } }, size: 128 });
    // 180 deg: the camera is at z -4.5, behind the back wall at z -2.5; the cells' centres (the look point) show the box
    const img = decodePNG(Buffer.from(r.image)), mid = (i) => { let s = 0, n = 0; for (let y = 60; y < 80; y++) for (let x = 0; x < 20; x++) { s += lum(img.data, (y * img.width + 6 + i * 134 + 54 + x) * 4); n++; } return s / n; };
    console.log(`X7 item 6: cell centres 0 deg ${mid(0).toFixed(1)}, 180 deg ${mid(2).toFixed(1)}`);
    assert.ok(mid(2) > 0.6 * mid(0), `the box shows from behind the wall: 180 deg ${mid(2).toFixed(1)} vs 0 deg ${mid(0).toFixed(1)}`);
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'item6-turntable-behind-wall.png'), Buffer.from(r.image)); }
  });
});
