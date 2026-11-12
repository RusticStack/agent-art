// E0: seeing a place. Near-plane clipping in the software rasterizer, named shots (eye, plan, aerial, walk), fog, the
// camera-following sky and the scale figure, in both renderers. No browser is needed: the three.js side is checked
// through a recording service (what the page is sent); the real-browser run is in e0-preview-browser.test.js (skips
// without a browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { makeCamera, renderCamera, renderViews, clipGroupNear, skyImage, cameraPitch } from '../src/raster3d.js';
import { figureDef, normShots, fogSpec,skySpec, planScale, drawPlanOverlay, overBackground } from '../src/placeview.js';
import { setPreviewService } from '../src/preview3/service.js';
import { argsToInternal } from '../src/model/style.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e0-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 24);

/** A flat-colour group of triangles (px): verts [[x,y,z]..], idx; normals up. */
function group(verts, idx, color = [200, 120, 60], extra = {}) {
  return { tex: { width: 1, height: 1, data: new Uint8ClampedArray([...color, 255]) }, pos: verts.flat(), nrm: verts.flatMap(() => [0, 1, 0]), uv: verts.flatMap(([x, , z]) => [x / 100, z / 100]), idx, ...extra };
}
const floorQuad = (R, y = 0) => group([[-R, y, -R], [R, y, -R], [R, y, R], [-R, y, R]], [0, 2, 1, 0, 3, 2]);
const px = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

// ---------- 1. near-plane clipping ----------
test('near plane: a ground plane that reaches behind an eye-level camera is drawn, not dropped', () => {
  const g = floorQuad(5000);
  const cam = makeCamera({ pos: [0, 54, 0], look: [0, 54, -100], fov: 65 }, 96, 96, [], {});
  const img = renderCamera([g], cam, 96, 96, { bg: [10, 20, 30] });
  assert.ok(img.drawn > 96 * 40, `the floor fills the lower half (${img.drawn} px)`);
  assert.deepEqual(px(img, 48, 5).slice(0, 3), [10, 20, 30], 'sky stays the background above the horizon');
  const low = px(img, 48, 90);
  assert.ok(low[0] > 100 && low[0] > low[2], `floor colour at the bottom: ${low}`);
  // the same plane through the old rule (a vertex behind = skipped, no clip pass) draws nothing
  const old = renderCamera([g], { ...cam, near: 0 }, 96, 96, { bg: [10, 20, 30] });
  assert.equal(old.drawn, 0, 'without the clip pass the whole plane is dropped');
});

test('near plane: a 60 km plane far below the camera is clipped to a guard band, so depth and fog stay smooth (no banding)', () => {
  const g = floorQuad(30000, -4160);
  const cam = makeCamera({ pos: [900, 54, 0], look: [3000, -500, 0], fov: 70 }, 96, 96, [], {});
  const fog = { color: [240, 200, 190], kind: 'linear', start: 700, end: 12000 };
  const img = renderCamera([g], cam, 96, 96, { bg: [0, 0, 0], fog });
  assert.equal(img.drawn, 96 * 56, 'the plane fills every row below its horizon');
  let prev = -1;
  for (let y = 60; y < 96; y++) { // fog thins toward the bottom: the red channel falls smoothly row by row, no stripes
    const p = px(img, 48, y), q = px(img, 20, y);
    assert.ok(Math.abs(p[0] - q[0]) <= 2, `row ${y} is the same across the width (${p[0]} vs ${q[0]})`);
    if (prev >= 0) assert.ok(p[0] <= prev + 1, `row ${y}: ${p[0]} does not jump back up from ${prev}`);
    prev = p[0];
  }
  const near = clipGroupNear(g, cam);
  let m = 0;
  for (const i of new Set(near.idx)) { const p = cam.project([near.pos[i * 3], near.pos[i * 3 + 1], near.pos[i * 3 + 2]]); m = Math.max(m, Math.abs(p[0] - 48), Math.abs(p[1] - 48)); }
  assert.ok(m <= 48 * 3 + 1, `every vertex a triangle uses stays inside the guard band (${m.toFixed(0)} px from the centre)`);
});

test('near plane: clipped vertices interpolate every attribute; whole triangles keep their group object', () => {
  const cam = makeCamera({ pos: [0, 10, 0], look: [0, 10, -1], fov: 60 }, 64, 64, [], { near: 1 });
  // one vertex behind the camera (z = +10), two in front (z = -9): cut at depth 1 (z = -1)
  const verts = [[-1, 10, 10], [1, 10, -9], [-1, 10, -9]];
  const g = group(verts, [0, 1, 2], [255, 255, 255], { alpha: [0, 1, 1], ao: [0, 1, 1], uv1: [0, 0, 1, 0, 0, 1] });
  const c = clipGroupNear(g, cam);
  assert.notEqual(c, g);
  assert.equal(c.pos.length / 3, 5, 'two cut vertices appended');
  assert.equal(c.idx.length / 3, 2, 'a triangle cut by the plane becomes a quad: two triangles');
  for (let i = 3; i < 5; i++) {
    assert.ok(Math.abs(c.pos[i * 3 + 2] - -1) < 1e-3, `cut vertex ${i} lies on the near plane`);
    assert.ok(Math.abs(Math.hypot(c.nrm[i * 3], c.nrm[i * 3 + 1], c.nrm[i * 3 + 2]) - 1) < 1e-6, 'normals stay unit length');
    assert.equal(c.uv.length / 2, 5);
    assert.ok(c.alpha[i] > 0 && c.alpha[i] < 1 && c.ao[i] > 0 && c.ao[i] < 1, 'alpha and ao are interpolated, not copied');
  }
  // t of the cut on the edge behind -> front: (-1 - 10) / (-9 - 10) = 11/19 of the way
  // (the cut sits at near x 1.0001, so the fraction is 11/19 to about 1e-4)
  assert.ok(Math.abs(c.alpha[3] - 11 / 19) < 1e-3 || Math.abs(c.alpha[4] - 11 / 19) < 1e-3);
  const front = group([[-5, 10, -9], [5, 10, -9], [0, 10, -20]], [0, 1, 2]);
  assert.equal(clipGroupNear(front, cam), front, 'nothing behind: the same object, so such cameras render as before');
  const back = group([[-5, 10, 5], [5, 10, 5], [0, 10, 9]], [0, 1, 2]);
  assert.equal(clipGroupNear(back, cam).idx.length, 0, 'wholly behind: dropped');
});

// ---------- golden safety ----------
// digests of software previews recorded on next/3d BEFORE this package (src/raster3d.js and the preview code unchanged)
const GOLDEN = { default: 'bc125e57559903fd37e425dd', iso_front: '85349186416f7fce64aa0d5f', placed: '09e5c022697cfb48ce3fee8c', moodsky: 'b6d98996809be6e34bbdc798', top: '137956b79bf428c7ca59bfa5' };
test('golden safety: previews whose cameras have nothing behind them are byte-identical to before E0', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'crate', parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32', bevel: 2 }, { type: 'box', w: 12, h: 40, d: 12, at: [30, 0, 0], color: '#3a7a5a' }] });
  const cases = {
    default: { name: 'crate' },
    iso_front: { name: 'crate', views: ['iso', 'front'], size: 160 },
    placed: { name: 'crate', views: [{ pos: [0, 60, 160], look: [0, 10, 0], fov: 55, label: 'c' }], size: 200 },
    moodsky: { name: 'crate', views: ['game', { pos: [80, 40, 120], look: [0, 10, 0], fov: 50 }], size: 192, mood: { sky: { top: '#c98aa8', horizon: '#ffc9a3', ground: '#f2cfcb', horizon_y: 0.5 }, key: { dir: [0.6, 0.35, 0.45], color: '#ffcfa6', strength: 1 } } },
    top: { name: 'crate', views: ['top', 'side'], size: 128 },
  };
  for (const [k, a] of Object.entries(cases)) assert.equal(sha(e.run('model_preview', { ...a, renderer: 'software' }).image), GOLDEN[k], `${k}: same bytes as before`);
});

test('golden safety: renderViews without fog / sky is the same as before the options existed', () => {
  const g = floorQuad(300);
  const a = renderViews([g], { views: ['game', 'iso'], size: 64 }), b = renderViews([g], { views: ['game', 'iso'], size: 64, fog: null, sky: null });
  assert.equal(sha(Buffer.from(a.data)), sha(Buffer.from(b.data)));
});

// ---------- options ----------
test('shots, fog and sky options: validated, with the fix in the error', () => {
  assert.deepEqual(normShots(undefined), null);
  assert.deepEqual(normShots(true).map((s) => s.shot), ['eye', 'plan', 'aerial']);
  assert.deepEqual(normShots('walk'), [{ shot: 'walk', frames: 4 }]);
  assert.deepEqual(normShots([{ shot: 'eye', count: 9, height: 1.6 }]), [{ shot: 'eye', count: 6, height: 1.6 }], 'eye count is capped at 6');
  assert.throws(() => normShots(['sky']), /eye, plan, aerial, walk/);
  assert.throws(() => normShots([{ shot: 'eye', height: -1 }]), /height must be a length above 0/);
  assert.throws(() => fogSpec({ start: 10, end: 5 }, 100), /0 <= start < end.*fog:\{color/);
  assert.throws(() => fogSpec({ density: 0 }, 100), /density must be above 0/);
  assert.throws(() => fogSpec({ color: 'nope' }, 100), /fog.color must be a colour/);
  assert.deepEqual(fogSpec({ color: '#102030', start: 1, end: 9 }, 100), { color: [16, 32, 48], kind: 'linear', start: 1, end: 9 });
  assert.equal(fogSpec({ density: 0.01 }, 100).kind, 'exp2');
  const f = fogSpec({ color: '#f3c3bd' }, 100);
  assert.ok(f.start > 0 && f.end > f.start, 'defaults come from the footprint');
  const sky = skySpec(undefined, f);
  assert.deepEqual(sky.horizon, f.color, 'fog alone gives a sky whose horizon is the fog colour');
  assert.equal(skySpec(undefined, null), null, 'no sky unless asked');
  assert.ok(skySpec(undefined, null, true).top, 'shots without a sky get daylight');
  assert.throws(() => skySpec(3, null), /sky must be true or/);
});

test('smooth style: shots height, fog start / end / density and figure positions are metres; sky is colours', () => {
  const def = { name: 'm', style: 'smooth' };
  const a = argsToInternal(def, { shots: ['eye', { shot: 'eye', height: 1.6 }], fog: { color: '#fff', start: 10, end: 100, density: 0.04 }, figure: [[2, 3], [1, 0, 1]], sky: { top: '#123' } }, 'model_preview');
  assert.deepEqual(a.shots, ['eye', { shot: 'eye', height: 51.2 }]);
  assert.deepEqual([a.fog.start, a.fog.end, a.fog.density], [320, 3200, 0.04 / 32], 'density is per metre: per px it is /32');
  assert.deepEqual(a.figure, [[64, 96], [32, 0, 32]]);
  assert.deepEqual(a.sky, { top: '#123' });
  assert.equal(argsToInternal(def, { figure: true }, 'model_preview').figure, true);
});

// ---------- a place to look at ----------
// railing posts along both long edges (1.25 m high): enough vertices (> 400) for the footprint trim to ignore the cloud sea
const posts = [];
for (let x = -900; x <= 900; x += 100) for (const z of [-620, 620]) posts.push({ type: 'box', w: 4, h: 40, d: 4, at: [x, 0, z], color: '#8c8f94' });
/** A plaza: a 60 x 40 m deck (32 px = 1 m), a 3 m high canopy, a tower, a cloud sea far below. */
const plaza = (e, extra = []) => e.run('model_create', {
  name: 'plaza', unwrap: false,
  parts: [
    { type: 'box', w: 1920, h: 24, d: 1280, at: [0, -24, 0], color: '#d9d6cf' },
    { type: 'box', w: 400, h: 12, d: 300, at: [-500, 96, 100], color: '#2fa7a0' },          // a canopy roof 3 m up
    { type: 'box', w: 120, h: 900, d: 120, at: [700, 0, -400], color: '#6a8fa8' },          // the tower
    { type: 'box', w: 90, h: 90, d: 90, at: [-200, 0, -300], color: '#c97a4a' },
    { type: 'box', w: 60000, h: 40, d: 60000, at: [0, -4200, 0], color: '#fbe6ea' },       // a cloud sea
    ...posts,
    ...extra,
  ],
});
const shotsOf = (r, kind) => r.shots.filter((s) => s.shot === kind);

test('eye shots: 1.7 m above a walkable surface, on the deck (not the cloud sea or the canopy), aimed at the mass centre / tallest structure', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const r = e.run('model_preview', { name: 'plaza', shots: ['eye'], size: 96, renderer: 'software' });
  const eyes = shotsOf(r, 'eye');
  assert.ok(eyes.length >= 2 && eyes.length <= 3, `default up to 3 eye views (${eyes.length})`);
  assert.equal(r.units, 'px');
  assert.match(r.walkable.source, /top-facing/);
  assert.match(r.notes.join(' '), /no walk area is tagged/);
  assert.ok(r.walkable.areas[0].area_m2 > 1000, `the deck is the largest area (${r.walkable.areas[0].area_m2} m2)`);
  for (const s of eyes) {
    assert.ok(Math.abs(s.pos[1] - (0 + 1.7 * 32)) < 1.5, `${s.label}: eye 54.4 px above the deck (${s.pos[1]})`);
    assert.ok(Math.abs(s.pos[0]) < 960 && Math.abs(s.pos[2]) < 640, `${s.label}: on the deck`);
    assert.deepEqual(Object.keys(s).sort(), ['aim', 'floor', 'fov', 'label', 'level', 'look', 'pos', 'shot']);
    assert.ok(['mass centre', 'tallest structure'].includes(s.aim));
  }
  assert.ok(eyes.some((s) => s.aim === 'mass centre'), 'one view toward the mass centre');
  // the tower (the tallest structure, at 700, -400) dominates this plaza's surface, so the mass centre is near it: some
  // eye looks within 30 degrees of it
  const toTower = (s) => { const a = Math.atan2(700 - s.pos[0], -400 - s.pos[2]), b = Math.atan2(s.look[0] - s.pos[0], s.look[2] - s.pos[2]); return Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180 / Math.PI; };
  assert.ok(eyes.some((s) => toTower(s) < 30), 'one view looks toward the tower');
  assert.deepEqual(r.place.tallest, [640, 900, -340], 'the tallest point is a corner of the tower top');
  // count and height options
  const r2 = e.run('model_preview', { name: 'plaza', shots: [{ shot: 'eye', count: 1, height: 64 }], size: 96, renderer: 'software' });
  assert.equal(shotsOf(r2, 'eye').length, 1);
  assert.ok(Math.abs(shotsOf(r2, 'eye')[0].pos[1] - 64) < 1.5, 'height is a length in model units');
  // the reply's camera is a free camera: the same view comes back, pixel for pixel in coverage
  const s0 = eyes[0], free = e.run('model_preview', { name: 'plaza', views: [{ pos: s0.pos, look: s0.look, fov: s0.fov, label: s0.label }], size: 96, renderer: 'software' });
  assert.ok(Math.abs(free.views[0].pixels - r.views[0].pixels) <= 0.005 * r.views[0].pixels, `the reply numbers (rounded to 0.1 px) reproduce the shot as a free camera: ${free.views[0].pixels} vs ${r.views[0].pixels} px`);
  assert.match(r.adjust, /views:\[\{pos, look, fov, label\}\]/);
});

test('eye shots at the same cameras are deterministic', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const a = e.run('model_preview', { name: 'plaza', shots: ['eye', 'plan', 'aerial'], size: 96, renderer: 'software' });
  const b = e.run('model_preview', { name: 'plaza', shots: ['eye', 'plan', 'aerial'], size: 96, renderer: 'software' });
  assert.equal(sha(a.image), sha(b.image));
  assert.deepEqual(a.shots, b.shots);
});

test('plan: orthographic top view with a scale bar of the stated length and a north arrow', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const r = e.run('model_preview', { name: 'plaza', shots: ['plan'], size: 256, renderer: 'software' });
  const plan = r.shots[0];
  assert.equal(plan.shot, 'plan');
  assert.match(plan.view, /north up = -z/);
  assert.equal(plan.size.length, 2);
  // the overlay: a white bar of nice-length x px-per-metre x scale at the bottom left, the arrow at the top right
  const S = 256, fit = [[-960, 0, -640], [960, 0, -640], [960, 0, 640], [-960, 0, 640]];
  const k = planScale(fit, S), cam = makeCamera('top', S, S, fit, {});
  assert.ok(Math.abs(cam.zoom - k) < 1e-9, 'planScale is the software camera\'s own scale (the three.js plan uses it)');
  const img = { width: S, height: S, data: new Uint8ClampedArray(S * S * 4).fill(0) };
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  drawPlanOverlay(img, k, 32);
  const barY = S - 14 + 1;
  let run = 0;
  for (let x = 8; x < S; x++) { const p = px(img, x, barY); if (p[0] > 200) run++; else if (run) break; }
  const nice = [0.5, 1, 2, 5, 10, 20, 50, 100].filter((m) => m * 32 * k <= S * 0.3).pop();
  assert.equal(run, Math.round(nice * 32 * k) + 1, `the bar is ${nice} m long at the plan's scale`);
  let arrow = 0;
  for (let y = 8; y < 32; y++) if (px(img, S - 14, y)[0] > 200) arrow++;
  assert.ok(arrow >= 15, `the north arrow shaft is drawn (${arrow} px)`);
  // the plan really looks down: the plaza deck colour is on the picture (the cloud sea behind it too)
  const dec = decodePNG(Buffer.from(r.image));
  assert.ok(dec.width >= S);
});

test('aerial: three-quarter view with the whole footprint inside the frame', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const r = e.run('model_preview', { name: 'plaza', shots: ['aerial'], size: 200, renderer: 'software' });
  const a = r.shots[0], cam = makeCamera({ pos: a.pos, look: a.look, fov: a.fov }, 200, 200, [], {});
  assert.equal(a.aim, 'whole footprint');
  assert.ok(a.pos[1] > a.look[1] + 100, 'looks down from above');
  const { footprint_min: lo, footprint_max: hi } = r.place;
  for (const x of [lo[0], hi[0]]) for (const z of [lo[1], hi[1]]) for (const y of [0, 900]) {
    const [sx, sy, , , behind] = cam.project([x, y, z]);
    assert.ok(!behind && sx >= 0 && sx <= 200 && sy >= 0 && sy <= 200, `corner ${x},${y},${z} projects to ${sx.toFixed(0)},${sy.toFixed(0)}`);
  }
});

test('walk: frames along the longest walkable path at eye height, advancing along it', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const r = e.run('model_preview', { name: 'plaza', shots: [{ shot: 'walk', frames: 5 }], size: 96, renderer: 'software' });
  const w = shotsOf(r, 'walk');
  assert.equal(w.length, 5);
  assert.ok(r.walkable.path_m > 30, `a path of ${r.walkable.path_m} m across the deck`);
  let total = 0;
  for (let i = 0; i < w.length; i++) {
    assert.ok(Math.abs(w[i].pos[1] - 54.4) < 1.5, 'eye height');
    assert.ok(Math.abs(w[i].look[1] - w[i].pos[1]) < 1e-6, 'level gaze along the path');
    if (i) total += Math.hypot(w[i].pos[0] - w[i - 1].pos[0], w[i].pos[2] - w[i - 1].pos[2]);
  }
  assert.ok(total / 32 > r.walkable.path_m * 0.7, 'the frames are spread along the path, not bunched');
});

test('walk markers are the walkable area when the model has them; none anywhere says so', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'hall', unwrap: false, parts: [
    { type: 'box', w: 640, h: 8, d: 320, at: [0, -8, 0], color: '#9aa4b0' },
    { type: 'box', w: 60, h: 90, d: 60, at: [100, 0, 20], color: '#4a7a9a' },
    { type: 'marker', kind: 'walk', at: [0, 0, 0], dir: [0, 0, 1], data: { w: 600, d: 300, room: 'hall' } },
  ] });
  const r = e.run('model_preview', { name: 'hall', shots: ['eye'], size: 64, renderer: 'software' });
  assert.equal(r.walkable.source, 'walk markers');
  assert.equal(r.notes, undefined, 'no fallback note when the walk area is tagged');
  e.run('model_create', { name: 'crate', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32' }] });
  const c = e.run('model_preview', { name: 'crate', shots: ['eye', 'walk'], size: 64, renderer: 'software' });
  assert.equal(c.walkable.source, 'none');
  assert.match(c.notes.join(' '), /no walkable area found/);
  assert.equal(shotsOf(c, 'eye').length, 1, 'an eye view is still returned, outside the footprint');
  assert.ok(Math.abs(shotsOf(c, 'eye')[0].pos[2]) > 16, 'the camera stands outside the crate');
  assert.equal(shotsOf(c, 'walk').length, 0);
});

test('shots, fog and figure refuse a posed or damaged state, naming the options to drop', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  assert.throws(() => e.run('model_preview', { name: 'plaza', shots: ['eye'], pose: 'x', renderer: 'software' }), /preview the model at rest: drop pose/);
  assert.throws(() => e.run('model_preview', { name: 'plaza', fog: true, lod: 1, renderer: 'software' }), /drop lod/);
});

// ---------- fog and sky ----------
test('fog: far surfaces fade to the fog colour, near ones keep theirs; orthographic views have none', () => {
  const g = floorQuad(100000);
  const cam = makeCamera({ pos: [0, 54, 0], look: [0, 54, -100], fov: 65 }, 96, 96, [], {});
  const fog = { color: [240, 200, 190], kind: 'linear', start: 200, end: 1500 };
  const plain = renderCamera([g], cam, 96, 96, { bg: [10, 20, 30] }), fogged = renderCamera([g], cam, 96, 96, { bg: [10, 20, 30], fog });
  const bottom = px(plain, 48, 94), bottomFog = px(fogged, 48, 94), far = px(fogged, 48, 49);
  assert.ok(Math.abs(bottom[0] - bottomFog[0]) < 6, 'the floor at your feet is not fogged');
  assert.ok(Math.abs(far[0] - 240) < 8 && Math.abs(far[1] - 200) < 8, `the floor at the horizon is the fog colour: ${far}`);
  const mid = px(fogged, 48, 54);
  assert.ok(mid[0] > bottomFog[0] && mid[0] < 240, 'haze grows with distance');
  const top = makeCamera('top', 96, 96, [[-50, 0, -50], [50, 0, 50]], {});
  const a = renderCamera([floorQuad(40)], top, 96, 96, {}), b = renderCamera([floorQuad(40)], top, 96, 96, { fog });
  assert.equal(sha(Buffer.from(a.data)), sha(Buffer.from(b.data)), 'no fog in an orthographic view');
  // the density form (squared, like three.js FogExp2)
  const dens = renderCamera([g], cam, 96, 96, { bg: [10, 20, 30], fog: { color: [240, 200, 190], kind: 'exp2', density: 1 / 800 } });
  assert.ok(px(dens, 48, 50)[0] > 200, 'exp2 fog also reaches the fog colour far away');
});

test('sky: the horizon follows the camera pitch, so looking down hides it and looking up lowers it', () => {
  const sky = { top: [20, 40, 200], horizon: [250, 220, 200], ground: [90, 90, 90] };
  const row = (pitch) => { const im = skyImage(64, 64, sky, { pitch, fov: 60 }); let best = 0, bd = 1e9; for (let y = 0; y < 64; y++) { const d = Math.abs(im[(y * 64) * 4] - 250) + Math.abs(im[(y * 64) * 4 + 2] - 200); if (d < bd) { bd = d; best = y; } } return best; };
  const f = 32 / Math.tan((30 * Math.PI) / 180);
  assert.ok(Math.abs(row(0) - 32) <= 1, 'level camera: horizon mid-frame');
  assert.ok(Math.abs(row(20) - (32 + f * Math.tan((20 * Math.PI) / 180))) <= 1.5, `looking up 20 degrees: horizon at row ${row(20)}`);
  const down = skyImage(64, 64, sky, { pitch: -50, fov: 60 });
  assert.ok(down[0] !== 20 || down[2] !== 200, 'looking steeply down: the top colour is gone, ground colours show');
  assert.ok(Math.abs(cameraPitch([0, -Math.sin(0.5), Math.cos(0.5)]) - (0.5 * 180) / Math.PI) < 1e-9, 'pitch of a camera looking up');
  const img = overBackground({ width: 1, height: 1, data: new Uint8ClampedArray([100, 0, 0, 128]) }, new Uint8ClampedArray([0, 200, 0, 255]));
  assert.deepEqual([...img.data], [50, 100, 0, 255], 'a shot composites over the sky by its alpha');
});

test('fog and sky in a preview call: haze shows with depth; the eye shots see the cloud sea', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const base = { name: 'plaza', shots: [{ shot: 'eye', count: 1 }], size: 128, renderer: 'software' };
  const a = e.run('model_preview', base);
  const b = e.run('model_preview', { ...base, fog: { color: '#f3c3bd', start: 400, end: 6000 } });
  assert.notEqual(sha(a.image), sha(b.image));
  assert.deepEqual(b.fog, { color: '#f3c3bd', start: 400, end: 6000 });
  assert.deepEqual(b.shots, a.shots, 'fog does not move the cameras');
  // a camera on the deck edge looking out and down: the cloud sea (3 triangles behind the near plane) is drawn
  const sea = e.run('model_preview', { name: 'plaza', views: [{ pos: [900, 54, 0], look: [3000, -500, 0], fov: 70, label: 'sea' }], size: 96, renderer: 'software', sky: { top: '#123456', horizon: '#ffeedd', ground: '#000000' } });
  const dec = decodePNG(Buffer.from(sea.image));
  // image: 96 px tile in a labelled sheet; look at the tile centre-bottom for the sea's colour #fbe6ea (lit)
  let pale = 0;
  for (let y = 60; y < 92; y++) for (let x = 12; x < 90; x++) { const p = px(dec, x, y); if (p[0] > 180 && p[1] > 150 && p[2] > 150) pale++; }
  assert.ok(pale > 300, `the cloud sea fills the lower view (${pale} px)`);
});

test('smooth style: fog numbers and eye height are metres, replies are metres', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'sp', style: 'smooth', texel_density: 32, unwrap: false, parts: [
    { type: 'box', w: 60, h: 0.6, d: 40, at: [0, -0.6, 0], texture: '#d9d6cf' },
    { type: 'box', w: 4, h: 28, d: 4, at: [20, 0, -10], texture: '#6a8fa8' },
  ] });
  const r = e.run('model_preview', { name: 'sp', shots: [{ shot: 'eye', count: 1, height: 1.6 }], fog: { color: '#f3c3bd', start: 40, end: 500 }, size: 64, renderer: 'software' });
  assert.equal(r.units, 'm');
  assert.deepEqual([r.fog.start, r.fog.end], [40, 500]);
  const eye = shotsOf(r, 'eye')[0];
  assert.ok(Math.abs(eye.pos[1] - 1.6) < 0.06, `eye height 1.6 m: ${eye.pos[1]}`);
  assert.ok(Math.abs(eye.pos[0]) <= 30.5 && Math.abs(eye.pos[2]) <= 20.5, 'position in metres, on the deck');
  assert.ok(r.place.height > 27 && r.place.height < 29, `height in metres: ${r.place.height}`);
});

// ---------- the scale figure ----------
test('figure: 1.8 m, drawn in previews only, never exported', () => {
  const e = new Engine({ home: tmp() });
  plaza(e);
  const exp = (name) => { const r = e.run('model_export', { name: 'plaza', path: path.join(tmp(), name) }); return fs.readFileSync(r.path || r.file || r.out); };
  const before = exp('a.glb');
  const r = e.run('model_preview', { name: 'plaza', shots: [{ shot: 'eye', count: 1 }], figure: true, size: 160, renderer: 'software' });
  assert.equal(r.figures.length, 1);
  assert.match(r.figure_note, /1\.8 m figure, preview only/);
  const nofig = e.run('model_preview', { name: 'plaza', shots: [{ shot: 'eye', count: 1 }], size: 160, renderer: 'software' });
  assert.notEqual(sha(r.image), sha(nofig.image), 'the figure changes the picture');
  const dec = decodePNG(Buffer.from(r.image)), dec0 = decodePNG(Buffer.from(nofig.image));
  let changed = 0;
  for (let i = 0; i < dec.data.length; i += 4) if (Math.abs(dec.data[i] - dec0.data[i]) + Math.abs(dec.data[i + 1] - dec0.data[i + 1]) + Math.abs(dec.data[i + 2] - dec0.data[i + 2]) > 60) changed++;
  assert.ok(changed > 60, `the figure covers a visible patch of the picture (${changed} px)`);
  const after = exp('b.glb');
  assert.ok(before.equals(after), 'the export is byte-identical after previews with a figure');
  assert.ok(!after.includes('_preview_figure'));
  // explicit positions: [x, z] gets the floor height, [x, y, z] is used as given
  const p = e.run('model_preview', { name: 'plaza', shots: ['plan'], figure: [[0, 0], [100, 5, 100]], size: 96, renderer: 'software' });
  assert.deepEqual(p.figures, [[0, 0, 0], [100, 5, 100]]);
  // the figure is 1.8 m tall: the kit figure built at 1.8 m x 32 px/m
  const fig = e.run('model_create', { ...figureDef(1.8 * 32), name: 'fig_probe' });
  assert.ok(Math.abs(fig.bounds_px.size[1] - 57.6) < 0.1, `figure height ${fig.bounds_px.size[1]} px = 1.8 m`);
  const fb =e.run('model_preview', { name: 'plaza', shots: ['plan'], figure: [[0, 0]], size: 64, renderer: 'software' });
  assert.equal(fb.figures.length, 1);
});

// ---------- the three.js side: what the page is sent ----------
class RecordingService {
  constructor() { this.jobs = []; }
  async render(glbs, opts) { this.jobs.push({ glbs, opts }); return { shots: opts.shots.map(() => ({ rgba: new Uint8Array(opts.width * opts.height * 4), drawn: 0 })), info: { kind: 'gpu' }, ao: opts.ao ? 'on' : 'off', ms: {} }; }
}
test('three.js preview: the same cameras, fog in metres, the figure as an extra glb, the core as the fit box', async () => {
  const rec = new RecordingService(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    plaza(e);
    const a = { name: 'plaza', shots: ['eye', 'plan', 'aerial'], fog: { color: '#f3c3bd', start: 640, end: 6400 }, figure: true, size: 128 };
    const sw = e.run('model_preview', { ...a, renderer: 'software' });
    const th = await e.run('model_preview', { ...a, renderer: 'three' });
    assert.match(th.renderer, /^three/);
    assert.deepEqual(th.shots, sw.shots, 'the same shots, positions and aims in both renderers');
    assert.deepEqual(th.fog, sw.fog);
    assert.deepEqual(th.figures, sw.figures);
    const { opts, glbs } = rec.jobs[0];
    assert.equal(opts.lighting, 'exterior_day', 'places are outdoors unless lighting says otherwise');
    assert.deepEqual(opts.fog, { color: '#f3c3bd', near: 20, far: 200 }, 'fog lengths in metres (px / 32)');
    assert.deepEqual(opts.extras, [1]);
    assert.equal(glbs.length, 2, 'model + figure');
    const persp = opts.cams.filter((c) => c.type === 'persp'), plan = opts.cams.find((c) => c.type === 'ortho');
    assert.equal(persp.length, sw.shots.length - 1);
    assert.ok(plan.fixed && persp.every((c) => c.fixed), 'no ground catcher under a place');
    const first = sw.shots.find((s) => s.shot === 'eye');
    assert.deepEqual(persp[0].pos.map((v) => +(v * 32).toFixed(1)), first.pos, 'camera position in metres = software px / 32');
    assert.ok(persp[0].near <= 0.11 && persp[0].far > 100, 'eye cameras clip at 10 cm');
    assert.ok(opts.fit.max[0] - opts.fit.min[0] < 70, 'the lighting is fitted to the core footprint, not the 1.9 km cloud sea');
    // without fog / figure the job carries neither
    const th2 = await e.run('model_preview', { name: 'plaza', shots: ['plan'], renderer: 'three', size: 64 });
    assert.equal(th2.shots.length, 1);
    assert.equal(rec.jobs[1].opts.fog, undefined);
    assert.equal(rec.jobs[1].opts.extras, undefined);
  } finally { setPreviewService(old); }
});

test('three.js preview: mood stays software-only, plain previews are unchanged (no fog / extras in the job)', async () => {
  const rec = new RecordingService(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    plaza(e);
    const r = await e.run('model_preview', { name: 'plaza', renderer: 'three', views: ['iso'], size: 64 });
    assert.match(r.renderer, /^three/);
    const { opts } = rec.jobs[0];
    assert.equal(opts.lighting, 'studio');
    assert.equal(opts.fog, undefined);
    assert.equal(opts.fit, undefined);
    const m = await e.run('model_preview', { name: 'plaza', renderer: 'three', shots: ['plan'], mood: true, size: 64 });
    assert.match(m.renderer, /software \(mood lighting is software-only\)/);
    assert.equal(rec.jobs.length, 1, 'the mood call never reached the browser');
  } finally { setPreviewService(old); }
});

// ---------- F1: upper-level eye shots that are mostly sky; strays far from the place ----------
test('F1 eye shots on an upper level that look out over nothing are re-aimed toward the centre of mass (or dropped) with a note', () => {
  const e = new Engine({ home: tmp() });
  const S = { style: 'smooth', unwrap: false };
  // a 24 m terrace on a column, 20 m over a plaza of crates: a level look from it sees sky
  const crates = [[-8, -8], [-4, 6], [3, -5], [6, 7], [-9, 4], [0, 0], [9, -9]].map(([x, z]) => ({ type: 'box', w: 1.5, h: 1, d: 1.5, at: [x, 0.3, z], color: '#aa7744' }));
  e.run('model_create', { name: 'terrace', ...S, class: 'structure', parts: [{ type: 'box', w: 40, h: 0.3, d: 40, color: '#cccccc' }, ...crates, { type: 'cylinder', r: 0.8, h: 20, at: [8, 0.3, 8], color: '#999999' }, { type: 'box', w: 24, h: 0.3, d: 24, at: [8, 20.3, 8], color: '#bbbbbb' }] });
  const r = e.run('model_preview', { name: 'terrace', shots: [{ shot: 'eye', count: 4 }], size: 96, renderer: 'software' });
  const eyes = shotsOf(r, 'eye'), up = eyes.map((s, i) => [s, i]).filter(([s]) => s.level === 2);
  assert.ok(up.length >= 1, `an eye stands on the terrace (levels ${eyes.map((s) => s.level)})`);
  for (const [s, i] of up) {
    assert.ok(r.views[i].pixels >= 0.5 * 96 * 96, `${s.label}: the upper eye sees the place, not sky (${r.views[i].pixels} of ${96 * 96} px drawn)`);
    assert.equal(s.aim, 'mass centre');
    const pitch = Math.atan2(s.look[1] - s.pos[1], Math.hypot(s.look[0] - s.pos[0], s.look[2] - s.pos[2])) * 180 / Math.PI;
    assert.ok(pitch < -5, `${s.label} looks down toward the mass (${pitch.toFixed(1)} deg)`);
  }
  assert.match(r.notes.join('\n'), /eye on level 2: the view was mostly sky \(\d+%\), re-aimed toward the centre of mass/);
  // lower levels are untouched: no note for them
  assert.equal(r.notes.filter((n) => /^eye on level/.test(n)).length, up.length);
});

test('F1 a deck with one small crate 500 m away: the crate is left out of the framing with a note, whatever the vertex count', () => {
  const e = new Engine({ home: tmp() });
  const S = { style: 'smooth', unwrap: false };
  const deck = { type: 'box', w: 20, h: 0.3, d: 20, color: '#cccccc' }, crate = { type: 'box', w: 0.5, h: 0.5, d: 0.5, at: [500, 0, 0], color: '#aa7744' };
  const benches = Array.from({ length: 40 }, (_, i) => ({ type: 'box', w: 1.2, h: 0.5, d: 0.5, at: [-8 + (i % 8) * 2, 0.3, -8 + Math.floor(i / 8) * 3], color: '#887766' }));
  for (const [name, parts] of [['yard_small', [deck, { type: 'box', w: 3, h: 2, d: 3, at: [4, 0.3, 4], color: '#887766' }, crate]], ['yard_big', [deck, ...benches, crate]]]) {
    e.run('model_create', { name, ...S, class: 'structure', parts });
    const r = e.run('model_preview', { name, shots: ['eye', 'plan', 'aerial'], size: 96, renderer: 'software' });
    assert.ok(r.place.footprint_max[0] <= 12 && r.place.footprint_min[0] >= -12, `${name}: the footprint is the deck, not 500 m (${JSON.stringify(r.place.footprint_max)})`);
    assert.match(r.notes.join('\n'), /1 small part more than 3 footprint widths from the place \(x 500, z 0 m\) left out of the framing/, name);
    const aerial = shotsOf(r, 'aerial')[0];
    assert.ok(Math.hypot(...aerial.pos) < 120, `${name}: the aerial frames the deck (camera ${JSON.stringify(aerial.pos)})`);
    for (const s of shotsOf(r, 'eye')) assert.ok(Math.abs(s.pos[0]) < 12 && Math.abs(s.pos[2]) < 12, `${name}: ${s.label} stands on the deck`);
  }
  // a crate beside the deck is part of the place: no note
  e.run('model_create', { name: 'yard_near', ...S, class: 'structure', parts: [deck, { ...crate, at: [14, 0, 0] }] });
  const near = e.run('model_preview', { name: 'yard_near', shots: ['aerial'], size: 96, renderer: 'software' });
  assert.ok(!(near.notes || []).some((n) => /small part/.test(n)), JSON.stringify(near.notes));
});
