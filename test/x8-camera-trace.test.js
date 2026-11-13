// X8: the cue fit that works (one solve over every cue), facets traced on the target, facet no-ops, occlusion
// through the fitted camera, sculpt from a side drawing, skew prism outlines. Neutral made-up shapes, synthetic cues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { camOf } from '../src/model/formcam.js';
import { fitCues, fitCuesLinear } from '../src/model/formcues.js';
import { buildForm } from '../src/model/form.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'x8-'));
/** A projector of a known camera with a fixed pseudo-random marking noise (px). */
function marker(cam, noise, seed0) {
  let seed = seed0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5;
  const c = camOf(cam);
  return (X) => c.project(X).slice(0, 2).map((v) => Math.round((v + rnd() * 2 * noise) * 100) / 100);
}
const D2R = Math.PI / 180;

// ---- item 1a: symmetry plane held vertical, the model's yaw against the floor lines solved --------------------------
const SHIP = { pos: [10, 9.754, 8.354], look: [-1.723, 0.162, -10.807], fov: 20.8, size: [1568, 875] };
function shipCues(noise = 1.5, yawDeg = 7) {
  const pr = marker(SHIP, noise, 7), y = yawDeg * D2R;
  const fl = (x, z) => [x * Math.cos(y) - z * Math.sin(y), 0, x * Math.sin(y) + z * Math.cos(y)];
  const seg = (a, b) => [pr(a), pr(b)];
  // a floor pad 9 x 22 m turned against the model (the model's symmetry plane is x = 0)
  const lines = [seg(fl(-4.5, -11), fl(4.5, -11)), seg(fl(-4.5, 9), fl(4.5, 9)), seg(fl(-4.5, -11), fl(-4.5, 11)), seg(fl(4.5, -11), fl(4.5, 11))];
  // short mirror pairs close together: their lines are nearly parallel in the image
  const P = [[1.6, 1.9, 2.0], [1.5, 2.0, 1.2], [1.7, 1.8, 0.3]];
  return { P, from: { ground: { lines }, symmetry: P.map((p, i) => ({ l: pr([-p[0], p[1], p[2]]), r: pr(p), id: `s${i}` })), length: { a: pr(fl(-4.5, -11)), b: pr(fl(4.5, -11)), metres: 9 }, centre: pr([0, 0, 0]) } };
}
test('item 1a: a model yawed 7 deg against the floor lines, short mirror pairs: the yaw is solved and the pairs fit well under the old vanishing-point solve', () => {
  const { from, P } = shipCues();
  const old = fitCuesLinear(from, 1568, 875), r = fitCues(from, 1568, 875);
  assert.ok(Math.abs(r.solved.floor_yaw_deg - 7) < 0.5, `floor yaw ${r.solved.floor_yaw_deg}`);
  const worst = (x) => Math.max(...x.residuals_px.symmetry);
  assert.ok(worst(r) < worst(old) / 2, `pair residuals ${r.residuals_px.symmetry} vs old ${old.residuals_px.symmetry}`);
  assert.ok(r.rms_px < 1, `rms ${r.rms_px}`);
  assert.ok(Math.abs(r.camera.fov - SHIP.fov) < 0.3, `fov ${r.camera.fov}`);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(r.camera.pos[k] - SHIP.pos[k]) < 0.2, `pos ${r.camera.pos}`);
  P.forEach((p, i) => { const q = r.points[`s${i}`]; assert.ok(q[1] > 0 && Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.06, `s${i} ${q} vs ${p}`); });
  assert.ok(r.dof.spare > 0 && !/exactly determined/.test(r.note ?? ''), JSON.stringify(r.dof));
  // the ground residuals are real (not 0 by construction): the pairs pull on the floor directions
  assert.ok(r.residuals_px.ground.some((x) => x > 0), JSON.stringify(r.residuals_px));
});
test('item 1a: 3+ floor lines per family are accepted as ground:{a, b}', () => {
  const pr = marker(SHIP, 0.5, 3), seg = (a, b) => [pr(a), pr(b)];
  const a = [-4, -1, 3].map((x) => seg([x, 0, -10], [x, 0, 10])), b = [-9, 0, 8].map((z) => seg([-4, 0, z], [4, 0, z]));
  const r = fitCues({ ground: { a, b }, length: { a: pr([-4, 0, -9]), b: pr([4, 0, -9]), metres: 8 } }, 1568, 875);
  assert.equal(r.residuals_px.ground.length, 6);
  assert.ok(Math.abs(r.camera.fov - SHIP.fov) < 0.3 && r.rms_px < 1, JSON.stringify(r.camera));
});

// ---- item 1b: a shifted lens centre (a level camera that still sees top faces) -----------------------------------------
const COCKPIT = { pos: [1.754, 2.0, 0.25], look: [-1, 2.0, 0.25], fov: 61.87, size: [1568, 875], offset: [-0.119, 0.723] };
function cockpitCues() {
  const pk = marker(COCKPIT, 0.5, 11), seg = ([a, b]) => [pk(a), pk(b)];
  const vertical = [[[0.5, 0.6, -0.9], [0.5, 1.4, -0.9]], [[-0.6, 0.3, 1.1], [-0.6, 1.5, 1.1]], [[0.2, 0.0, 1.6], [0.2, 0.9, 1.6]], [[-0.8, 0.5, -1.5], [-0.8, 1.6, -1.5]]].map(seg);
  const pairs = [[0.4, 1.1, -0.3], [0.4, 0.75, -0.3], [0.55, 1.3, 0.8]];
  const rim = Array.from({ length: 10 }, (_, k) => { const t = (k / 10) * 2 * Math.PI; return pk([0.4 + 0.07 * Math.cos(t), 0.75, -0.3 + 0.07 * Math.sin(t)]); });
  return { vertical, symmetry: pairs.map((p) => ({ l: pk([-p[0], p[1], p[2]]), r: pk(p) })), circle: { pts: rim }, length: { a: pk([-0.4, 1.1, -0.3]), b: pk([0.4, 1.1, -0.3]), metres: 0.8, on: 'pair' }, centre: pk([0, 0, 0]) };
}
test('item 1b: a level camera with its lens centre far above the image: principal:"solve" recovers the offset, the fov comes from a circle', () => {
  const from = cockpitCues();
  // the centred solve cannot express it (with fov given it builds a wrong camera)
  const old = fitCuesLinear(from, 1568, 875, { fov: 62 });
  assert.ok(Math.hypot(...old.camera.pos.map((v, k) => v - COCKPIT.pos[k])) > 1, JSON.stringify(old.camera));
  const r = fitCues({ ...from, principal: 'solve' }, 1568, 875);
  assert.ok(Math.abs(r.camera.offset[0] - COCKPIT.offset[0]) < 0.004 && Math.abs(r.camera.offset[1] - COCKPIT.offset[1]) < 0.004, `offset ${r.camera.offset}`);
  assert.ok(Math.abs(r.camera.fov - COCKPIT.fov) < 1, `fov ${r.camera.fov}`);
  assert.ok(Math.hypot(...r.camera.pos.map((v, k) => v - COCKPIT.pos[k])) < 0.05, `pos ${r.camera.pos}`);
  assert.ok(r.rms_px < 1 && r.confidence === 'high', JSON.stringify(r));
  assert.match(r.offset_mode, /solved/);
  // a given lens centre works too
  const g = fitCues({ ...from, principal: [1568 * (0.5 - 0.119), 875 * (0.5 - 0.723)] }, 1568, 875);
  assert.ok(Math.abs(g.camera.offset[1] - 0.723) < 0.001 && Math.abs(g.camera.fov - COCKPIT.fov) < 1, JSON.stringify(g.camera));
});
test('item 1b: a centred solve of a shifted image says how to fix it when the origin lands above the horizon', () => {
  const from = cockpitCues();
  // a floor point above the centred horizon: the old message gains the fix
  const { pr, base } = levelCues();
  assert.throws(() => fitCues({ ...base, centre: [600, 120] }, 1200, 800, { fov: 42 }), /above the solved horizon.*principal:"solve"/);
  // with the pairs the centred solve fits badly and says what to try
  const c = fitCues(from, 1568, 875, { fov: 62 });
  assert.ok(c.rms_px > 3 && /principal:"solve"/.test(c.note ?? ''), JSON.stringify(c));
});

// ---- item 1c: the focal length when upright edges are parallel ----------------------------------------------------------
const LEVEL = { pos: [0, 1.6, 6], look: [0.4, 1.6, 0], fov: 42, size: [1200, 800] };
function levelCues(seed = 5) {
  const pr = marker(LEVEL, 0.4, seed), seg = ([a, b]) => [pr(a), pr(b)];
  return {
    pr,
    base: { ground: { a: [seg([[-2, 0, -1], [-2, 0, 3]]), seg([[2, 0, -1], [2, 0, 3]])] }, vertical: [seg([[-2, 0, -1], [-2, 1.2, -1]]), seg([[2, 0, 0], [2, 1, 0]]), seg([[1, 0, -2], [1, 2, -2]])] },
  };
}
test('item 1c: parallel upright edges and one floor family: the fov comes from a right angle, a rectangle\'s aspect or two lengths; without them the error names those cues', () => {
  const { pr, base } = levelCues();
  assert.throws(() => fitCues(base, 1200, 800), /focal length.*circle.*right angle/s);
  const ra = fitCues({ ...base, right_angle: [[pr([-1, 0, 2.5]), pr([-1, 0, 0]), pr([1.5, 0, 0])]] }, 1200, 800);
  assert.ok(Math.abs(ra.camera.fov - 42) < 1, `right angle fov ${ra.camera.fov}`);
  const rc = fitCues({ ...base, rect: { pts: [[-1, 0, 0], [1, 0, 0], [1, 0, 2], [-1, 0, 2]].map(pr), aspect: 1 } }, 1200, 800);
  assert.ok(Math.abs(rc.camera.fov - 42) < 1, `rect fov ${rc.camera.fov}`);
  const ln = fitCues({ ...base, length: [{ a: pr([-2, 0, 3]), b: pr([2, 0, 3]), metres: 4 }, { a: pr([-1, 0, -1]), b: pr([-1, 0, 3]), metres: 4 }] }, 1200, 800);
  assert.ok(Math.abs(ln.camera.fov - 42) < 1.5, `lengths fov ${ln.camera.fov}`);
  assert.ok(Math.abs(ln.camera.pos[1] - 1.6) < 0.05, `height ${ln.camera.pos}`);
  const el = fitCues({ ...base, circle: { ellipse: ellipseOf(LEVEL, [0.5, 0, 1], 0.6) } }, 1200, 800);
  assert.ok(Math.abs(el.camera.fov - 42) < 1, `ellipse fov ${el.camera.fov}`);
});
/** [cx, cy, rx, ry, rot] of a level circle seen through a camera (the exact conic through 5 projected rim points). */
function ellipseOf(cam, c0, rad) {
  const c = camOf(cam), P = Array.from({ length: 5 }, (_, k) => { const t = (k / 5) * 2 * Math.PI; return c.project([c0[0] + rad * Math.cos(t), c0[1], c0[2] + rad * Math.sin(t)]).slice(0, 2); });
  // a x^2 + b xy + c y^2 + d x + e y = 1 (5 unknowns, Gauss)
  const M = P.map(([x, y]) => [x * x, x * y, y * y, x, y, 1]);
  for (let i = 0; i < 5; i++) { let p = i; for (let r = i + 1; r < 5; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < 5; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let k = i; k < 6; k++) M[r][k] -= f * M[i][k]; } }
  const [A, B, C, Dd, E] = M.map((row, i) => row[5] / row[i]);
  const den = B * B - 4 * A * C, x0 = (2 * C * Dd - B * E) / den, y0 = (2 * A * E - B * Dd) / den;
  const F = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + Dd * x0 + E * y0 - 1, rot = 0.5 * Math.atan2(B, A - C);
  const ca = Math.cos(rot), sa = Math.sin(rot), Ap = A * ca * ca + B * ca * sa + C * sa * sa, Cp = A * sa * sa - B * ca * sa + C * ca * ca;
  return [x0, y0, Math.sqrt(-F / Ap), Math.sqrt(-F / Cp), rot / D2R];
}

// ---- item 1d: honest residuals ------------------------------------------------------------------------------------------
test('item 1d: exactly determined cues say so and ask for a hold-out cue; check cues are not used and report their residual', () => {
  const pr = marker(SHIP, 0.5, 9), seg = (a, b) => [pr(a), pr(b)];
  const lines = [seg([-4, 0, -9], [4, 0, -9]), seg([-4, 0, 8], [4, 0, 8]), seg([-4, 0, -9], [-4, 0, 9]), seg([4, 0, -9], [4, 0, 9])];
  const from = { ground: { lines }, length: { a: pr([-4, 0, -9]), b: pr([4, 0, -9]), metres: 8 } };
  const r = fitCues(from, 1568, 875);
  assert.equal(r.dof.spare, 0);
  assert.match(r.note, /exactly determined.*check/);
  assert.notEqual(r.confidence, 'high');
  const good = fitCues({ ...from, check: [{ vertical: [seg([0, 0, 0], [0, 2, 0]), seg([3, 0, 5], [3, 1.5, 5])] }] }, 1568, 875);
  assert.ok(good.check_px.vertical.length === 2 && good.check_px.rms_px < 2, JSON.stringify(good.check_px));
  assert.deepEqual(good.camera, r.camera, 'a check cue does not move the camera');
  const bad = fitCues({ ...from, check: [{ vertical: [seg([0, 0, 0], [0.8, 2, 0]), seg([3, 0, 5], [3.6, 1.5, 5])] }] }, 1568, 875);
  assert.ok(bad.check_px.rms_px > 10 && /check cues disagree/.test(bad.note), JSON.stringify(bad));
});
test('item 1d: one mirror pair with the floor says the yaw rests on it alone (never silently floor family a)', () => {
  const { from } = shipCues(0.5);
  const r = fitCues({ ...from, symmetry: from.symmetry.slice(0, 1) }, 1568, 875);
  assert.match(r.note ?? '', /1 mirror pair/);
});

// ---- item 2: trace facets on the target --------------------------------------------------------------------------------
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelops.js';
import { encodePNG } from '../src/png.js';
const TCAM = { pos: [3.2, 3, 5], look: [0, 0.4, 0], fov: 40, size: [800, 600] };
/** A closed block 2 x 1 x 4 m, its top and sides in 4 bays along z (inner edges the trace must cross). Half (x >= 0) when mirrored. */
function block(half = false) {
  const points = {}, faces = [], zs = [-2, -1, 0, 1, 2], X = half ? [0, 1] : [-1, 1];
  zs.forEach((z, k) => { points[`a${k}`] = [X[0], 0, z]; points[`b${k}`] = [X[1], 0, z]; points[`c${k}`] = [X[1], 1, z]; points[`d${k}`] = [X[0], 1, z]; });
  for (let k = 0; k < 4; k++) {
    const j = k + 1;
    faces.push([`d${k}`, `c${k}`, `c${j}`, `d${j}`], [`b${k}`, `a${k}`, `a${j}`, `b${j}`], [`c${k}`, `b${k}`, `b${j}`, `c${j}`]);
    if (!half) faces.push([`a${k}`, `d${k}`, `d${j}`, `a${j}`]);
  }
  faces.push(half ? ['a0', 'b0', 'c0', 'd0'] : ['a0', 'b0', 'c0', 'd0'], ['d4', 'c4', 'b4', 'a4']);
  return { ...(half ? { mirror: 'x' } : {}), points, masses: [{ id: 'body', faces }], cameras: { ref: { ...TCAM } } };
}
const tpx = (X) => camOf(TCAM).project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
test('item 2: polygons drawn on the reference become named facets on the surface (mass closed), lines become ridges', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'tb', form: block() });
  const top = [[-0.5, 1, -1.5], [0.6, 1, -1.2], [0.4, 1, 0.8], [-0.6, 1, 0.5]], side = [[1, 0.2, -1.5], [1, 0.8, -1.5], [1, 0.8, 0.5], [1, 0.2, 0.5]];
  const r = e.run('model_form', { name: 'tb', trace: { cam: 'ref', mass: 'body', polys: [{ id: 'deck', pts: top.map(tpx), tone: 0.15 }, { id: 'flank', pts: side.map(tpx) }], ridges: [[[-0.7, 1, 1.5], [0.7, 1, 1.4]].map(tpx)] } });
  assert.equal(r.trace.facets, 2, JSON.stringify(r.trace));
  assert.ok(r.trace.reprojection_px < 0.5, JSON.stringify(r.trace));
  assert.ok(r.trace.ridges >= 9, JSON.stringify(r.trace));
  assert.equal(r.trace.not_projected, undefined);
  const m = r.masses.find((x) => x.mass === 'body');
  assert.equal(m.closed, true, JSON.stringify(m));
  assert.ok(!m.self_intersections, JSON.stringify(m.self_intersections));
  // the facet's corners are the drawn pixels, lifted onto the surface
  const b = buildForm(storedForm(e, 'tb'));
  const deck = b.masses[0].polys.find((p) => p.id === 'body.deck');
  assert.ok(deck && deck.tstep === 0.15, 'the facet carries its tone step');
  const ys = deck.ids.map((id) => b.P.get(id)[1]);
  assert.ok(ys.every((y) => Math.abs(y - 1) < 1e-9), `deck on the top face: ${ys}`);
  for (const q of top) assert.ok(deck.ids.some((id) => Math.hypot(...b.P.get(id).map((v, k) => v - q[k])) < 0.01), `corner ${q} on the facet`);
});
test('item 2: a mirrored mass takes the drawing on its hidden half; a polygon off the mass is reported', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'tm', form: block(true) });
  const side = [[1, 0.2, -1.5], [1, 0.8, -1.5], [1, 0.8, 0.5], [1, 0.2, 0.5]];
  const r = e.run('model_form', { name: 'tm', trace: { cam: 'ref', mass: 'body', polys: [{ id: 'flank', pts: side.map(tpx) }, { id: 'air', pts: [[5, 5], [30, 5], [30, 30]] }] } });
  assert.equal(r.trace.facets, 1);
  assert.match(r.trace.not_projected.join(' '), /air/);
  const b = buildForm(storedForm(e, 'tm'));
  const L = b.masses[0].polys.filter((p) => p.id === 'body.flank' || p.id === 'body.flank_m');
  assert.equal(L.length, 2, b.masses[0].polys.map((p) => p.id).join(','));
  const xs = L.map((p) => p.ids.map((id) => b.P.get(id)[0]));
  assert.ok(xs[0].every((x) => Math.abs(x - 1) < 1e-9) && xs[1].every((x) => Math.abs(x + 1) < 1e-9), JSON.stringify(xs));
  assert.equal(r.masses.find((x) => x.mass === 'body').closed, true);
});
test('item 2: tone_from:"ref" stores each traced facet\'s light-to-dark step from the reference (bounded, reported)', () => {
  const home = tmp(), e = new Engine({ home });
  const A = [[-0.8, 1, -1.8], [0.8, 1, -1.8], [0.8, 1, -0.2], [-0.8, 1, -0.2]].map(tpx), B = [[-0.8, 1, 0.2], [0.8, 1, 0.2], [0.8, 1, 1.8], [-0.8, 1, 1.8]].map(tpx), S = [[1, 0.2, -1.5], [1, 0.8, -1.5], [1, 0.8, 1.5], [1, 0.2, 1.5]].map(tpx);
  // a made-up reference: two top facets of different value, a darker side
  const W = 800, H = 600, data = new Uint8ClampedArray(W * H * 4).fill(255);
  const inside = (q, L) => { let s = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > q[1]) !== (L[j][1] > q[1]) && q[0] < ((L[j][0] - L[i][0]) * (q[1] - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) s = !s; return s; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = [x + 0.5, y + 0.5], v = inside(q, A) ? 220 : inside(q, B) ? 140 : inside(q, S) ? 90 : 128; data.set([v, v, v, 255], (y * W + x) * 4); }
  const file = path.join(home, 'ref.png');
  fs.writeFileSync(file, encodePNG(W, H, data));
  const f = block(); f.cameras.ref = { ...TCAM, image: file };
  e.run('model_form', { name: 'tt', form: f });
  const r = e.run('model_form', { name: 'tt', trace: { cam: 'ref', mass: 'body', polys: [{ id: 'fa', pts: A }, { id: 'fb', pts: B }, { id: 'fs', pts: S }], tone_from: 'ref' } });
  const st = r.trace.tone_from_ref.steps;
  assert.equal(st.length, 3);
  assert.ok(st[0] > st[1] + 0.2, `the lighter top facet steps up: ${st}`);
  assert.ok(st.every((t) => Math.abs(t) <= 0.45), `bounded: ${st}`);
  const polys = storedForm(e, 'tt').masses[0].trace.polys;
  assert.deepEqual(polys.map((p) => p.tone), st);
  assert.equal(r.trace.facets, 3);
});
const storedForm = (e, name) => JSON.parse(JSON.stringify(modelDefs(e).get(name).blueprint.form));

// ---- item 4: occlusion through the fitted camera ----------------------------------------------------------------------
/** A box mass {points, mass} from lo..hi (metres). */
function boxMass(id, lo, hi) {
  const c = (i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]], points = {};
  for (let i = 0; i < 8; i++) points[`${id}${i}`] = c(i);
  const F = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return { points, mass: { id, faces: F.map((f) => f.map((i) => `${id}${i}`)) } };
}
test('item 4: form {visible:{cam}} gives each mass\'s seen share and what covers it; a mass hidden by one authored after it is warned; overlay replies carry one line', () => {
  const e = new Engine({ home: tmp() });
  const back = boxMass('panel', [-0.5, 0, -1], [0.5, 0.6, -0.8]), slab = boxMass('slab', [-1.5, 0, 0], [1.5, 1.5, 0.3]), side = boxMass('post', [1.2, 0, -0.5], [2.2, 2, -0.3]);
  const cam = { pos: [0, 1, 6], look: [0, 0.6, 0], fov: 40, size: [640, 400] };
  e.run('model_form', { name: 'occ', form: { points: { ...back.points, ...slab.points, ...side.points }, masses: [back.mass, slab.mass, side.mass], cameras: { ref: cam } } });
  const r = e.run('model_form', { name: 'occ', visible: { cam: 'ref' } });
  const row = (id) => r.visible.masses.find((m) => m.mass === id);
  assert.ok(row('panel').visible < 0.05 && row('panel').covered_by[0].mass === 'slab', JSON.stringify(r.visible));
  assert.match(row('panel').covered_by[0].face, /^slab\.f\d+$/);
  assert.ok(row('slab').visible > 0.95, JSON.stringify(row('slab')));
  assert.ok(row('post').visible > 0.2 && row('post').visible < 0.9 && row('post').covered_by[0].mass === 'slab', JSON.stringify(row('post')));
  assert.match(r.visible.warnings[0], /panel is hidden from ref behind slab \(face slab\.f\d+, authored after it\)/);
  const file = path.join(e.home ?? tmp(), 'blank.png');
  fs.writeFileSync(file, encodePNG(640, 400, new Uint8ClampedArray(640 * 400 * 4).fill(90)));
  const o = e.run('model_form', { name: 'occ', merge: { cameras: { ref: { ...cam, image: file } } }, overlay: { cam: 'ref' } });
  assert.match(o.occlusion, /1 mass hidden \(panel is hidden from ref behind slab/);
});

// ---- item 5: sculpt from a side drawing --------------------------------------------------------------------------------
const GRIP = [[0, 0], [0.035, 0.004], [0.05, -0.06], [0.042, -0.12], [0.012, -0.125], [-0.004, -0.06]];   // a made-up handle side outline [z, y]
test('item 5: sculpt:{outline, width, crown, facets} builds a closed faceted solid with a real cross-section', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_form', { name: 'sg', form: { masses: [{ id: 'handle', sculpt: { outline: GRIP, width: 0.032, crown: 0.4, facets: 2 } }] } });
  const m = r.masses[0];
  assert.ok(m.closed && !m.self_intersections, JSON.stringify(m));
  assert.equal(m.faces, 6 + 2 * 2 * 6 + 2);
  const b = buildForm(storedForm(e, 'sg')), xs = [...b.P.entries()].filter(([id]) => id.startsWith('handle_sc')).map(([, p]) => p[0]);
  assert.ok(Math.abs(Math.max(...xs) - 0.016) < 1e-6 && Math.abs(Math.min(...xs) + 0.016) < 1e-6, `flat sides at +-width/2: ${Math.min(...xs)}..${Math.max(...xs)}`);
  const rim = [...b.P.entries()].filter(([id]) => /^handle_sc0r/.test(id)).map(([, p]) => p[0]);
  assert.ok(rim.every((x) => Math.abs(x - 0.016 * 0.6) < 1e-6), `the outline edge is crowned in: ${rim}`);
  assert.throws(() => e.run('model_form', { name: 'sx', form: { masses: [{ id: 'h', sculpt: { outline: GRIP, width: [0.03, 0.03] } }] } }), /one value per outline point/);
});
test('item 5: to_form {part:"<side path>", style:"sculpt"} turns a blueprint side path into a sculpted mass and hides the source', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_blueprint', { name: 'gun', blueprint: { units: 'm', views: { side: { paths: [{ id: 'grip', pts: GRIP, depth: [-0.016, 0.016] }] } } } });
  const r = e.run('model_form', { name: 'gun', to_form: { part: 'grip', style: 'sculpt', crown: 0.5, facets: 3 } });
  assert.equal(r.to_form.mass, 'grip_sculpt');
  const m = r.masses.find((x) => x.mass === 'grip_sculpt');
  assert.ok(m.closed && !m.self_intersections && m.faces === 6 + 2 * 3 * 6 + 2, JSON.stringify(m));
  assert.throws(() => e.run('model_form', { name: 'gun', to_form: { part: 'nope', style: 'sculpt' } }), /side paths: grip/);
});

// ---- item 6: prism loops at different depths, a frame on a raked face ----------------------------------------------------
test('item 6: a prism loop with points at different depths builds on its best plane (no crossing), the shift is reported', () => {
  const e = new Engine({ home: tmp() });
  const points = { p0: [0, 0, 0], p1: [1, 0, 0.12], p2: [1.2, 0.8, -0.05], p3: [0.1, 0.9, 0.15], p4: [-0.2, 0.5, -0.1] };
  const r = e.run('model_form', { name: 'pr', form: { points, masses: [{ id: 'slabp', prism: { loop: ['p0', 'p1', 'p2', 'p3', 'p4'], depth: 0.04 } }] } });
  const m = r.masses[0];
  assert.ok(m.closed && !m.self_intersections, JSON.stringify(m));
  assert.match(m.notes[0], /not flat .* moved up to 0\.13\d+ m/);
  // a flat loop is unchanged (no note, the loop's own points)
  const flat = e.run('model_form', { name: 'pf', form: { points: { a: [0, 0, 0], b: [1, 0, 0], c: [1, 1, 0], d: [0, 1, 0] }, masses: [{ id: 'pl', prism: { loop: ['a', 'b', 'c', 'd'], depth: 0.05 } }] } });
  assert.equal(flat.masses[0].notes, undefined);
});
test('item 6: a frame on a raked face keeps its recess inside the mass (it used to cross the neighbouring face)', () => {
  const e = new Engine({ home: tmp() });
  const points = { a: [-0.3, 0, 0], b: [0.3, 0, 0], c: [0.3, 0.5, 0], d: [-0.3, 0.5, 0], e: [-0.3, 0, 2], f: [0.3, 0, 2], g: [0.3, 0.5, 3], h: [-0.3, 0.5, 3] };
  const faces = [{ id: 'pod.back', pts: ['d', 'c', 'b', 'a'] }, { id: 'pod.front', pts: ['e', 'f', 'g', 'h'] }, ['a', 'b', 'f', 'e'], ['d', 'h', 'g', 'c'], ['a', 'e', 'h', 'd'], ['b', 'c', 'g', 'f']];
  const r = e.run('model_form', { name: 'pod', form: { points, masses: [{ id: 'pod', faces, detail: [{ frame: 'pod.front', w: 0.07, d: 0.06 }] }] } });
  const m = r.masses[0];
  assert.ok(m.closed && !m.self_intersections, JSON.stringify(m));
  assert.match(m.notes.join(' '), /frame on pod\.front: depth 0\.06 m .* keeps it inside/);
  // a square face takes the full depth (no note)
  const sq = e.run('model_form', { name: 'pod2', form: { points: { ...points, g: [0.3, 0.5, 2], h: [-0.3, 0.5, 2] }, masses: [{ id: 'pod', faces, detail: [{ frame: 'pod.front', w: 0.07, d: 0.06 }] }] } });
  assert.ok(sq.masses[0].closed && !sq.masses[0].notes, JSON.stringify(sq.masses[0]));
});

// ---- item 3: facet never a silent no-op ---------------------------------------------------------------------------------
/** A long closed slab 3 x 1 x 12 m in 6 bays (big faces), a ridge along its top +x edge. */
function slab(facet) {
  const points = {}, faces = [], N = 6;
  const sec = [[-1.5, 0], [1.5, 0], [1.5, 1], [-1.5, 1]];
  for (let k = 0; k <= N; k++) sec.forEach(([x, y], i) => { points[`s${k}_${i}`] = [x, y, -6 + (12 * k) / N]; });
  for (let k = 0; k < N; k++) for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; faces.push([`s${k}_${i}`, `s${k}_${j}`, `s${k + 1}_${j}`, `s${k + 1}_${i}`]); }
  faces.push([3, 2, 1, 0].map((i) => `s0_${i}`), [0, 1, 2, 3].map((i) => `s${N}_${i}`));
  return { points, masses: [{ id: 'hull', faces, ridges: [{ id: 'edge', pts: Array.from({ length: N + 1 }, (_, k) => `s${k}_2`) }], facet }] };
}
test('item 3: fine_near.radius smaller than the faces still splits near the ridge (was 60 -> 60)', () => {
  const b = buildForm(slab({ size: [0.5, 3], fine_near: { ridges: true, radius: 0.4 }, seed: 2 }));
  const f = b.masses[0].faceted;
  assert.ok(f.faces_after > f.faces_before + 20, JSON.stringify(f));
  assert.equal(f.warning, undefined);
});
test('item 3: a size larger than every face warns with the reason and a size that works', () => {
  const b = buildForm(slab({ size: [3, 8], seed: 2 }));
  const f = b.masses[0].faceted;
  assert.equal(f.faces_after, f.faces_before);
  const m = /no face was split.*give size \[([\d.]+), ([\d.]+)\]/.exec(f.warning);
  assert.ok(m, f.warning);
  const b2 = buildForm(slab({ size: [Number(m[1]), Number(m[2])], seed: 2 }));
  assert.ok(b2.masses[0].faceted.faces_after > b2.masses[0].faceted.faces_before, JSON.stringify(b2.masses[0].faceted));
  const one = buildForm(slab({ size: 9, seed: 2 })).masses[0].faceted;
  assert.match(one.warning, /give size [\d.]+ or smaller/);
});
