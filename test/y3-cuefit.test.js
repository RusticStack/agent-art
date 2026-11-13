// Y3 item 3: a stable cue fit. Synthetic cameras and made-up scenes; marks carry a fixed pseudo-random noise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { camOf } from '../src/model/formcam.js';
import { fitCues } from '../src/model/formcues.js';

const D2R = Math.PI / 180, W = 1568, H = 875;
function marker(cam, noise, seed0) {
  let seed = seed0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5;
  const c = camOf(cam);
  return (X) => c.project(X).slice(0, 2).map((v) => Math.round((v + rnd() * 2 * noise) * 100) / 100);
}
const angle = (a, b) => { const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b); return Math.acos(Math.max(-1, Math.min(1, d))) / D2R; };
const viewDir = (c) => [c.look[0] - c.pos[0], c.look[1] - c.pos[1], c.look[2] - c.pos[2]];

// ---- a craft on a pad: floor lines in two families, three mirror pairs, one pair length --------------------------------
const PAD = { pos: [9, 8.2, 11.5], look: [0.2, 0.9, -1.2], fov: 21, size: [W, H] };
function padCues(noise = 1.2) {
  const pr = marker(PAD, noise, 5), y = 6 * D2R;
  const fl = (x, z) => [x * Math.cos(y) - z * Math.sin(y), 0, x * Math.sin(y) + z * Math.cos(y)];
  const seg = (a, b) => [pr(a), pr(b)];
  const a = [-9, -2, 6].map((z) => seg(fl(-6, z), fl(5, z))), b = [-6, 1, 5].map((x) => seg(fl(x, -9), fl(x, 7)));
  const P = [[4, 1.3, -3], [1.6, 1.9, -1.5], [4.2, 1.1, 1.5]];
  const symmetry = P.map((p, i) => ({ l: pr([-p[0], p[1], p[2]]), r: pr(p), id: `s${i}` }));
  return { pr, from: { ground: { a, b }, symmetry, length: { a: symmetry[0].l, b: symmetry[0].r, metres: 8, on: 'pair' } } };
}

test('the centre mark only names the floor point: fov, direction and rms do not change with it', () => {
  const { pr, from } = padCues();
  // the true floor point under the symmetry plane, a point 1.2 m too high (pairs then lift under that floor), one far off
  const centres = [pr([0, 0, 0]), pr([0, 1.6, 2]), pr([0, 0, -7])];
  const R = centres.map((centre) => fitCues({ ...from, centre }, W, H));
  for (const r of R) {
    assert.ok(Math.abs(r.camera.fov - R[0].camera.fov) < 0.05, `fov ${R.map((x) => x.camera.fov)}`);
    assert.ok(Math.abs(r.rms_px - R[0].rms_px) < 0.05, `rms ${R.map((x) => x.rms_px)}`);
    assert.ok(Math.abs(r.look_down_deg - R[0].look_down_deg) < 0.05, `look down ${R.map((x) => x.look_down_deg)}`);
    assert.ok(angle(viewDir(r.camera), viewDir(R[0].camera)) < 0.05, 'view direction');
  }
  assert.ok(Math.abs(R[0].camera.fov - PAD.fov) < 1 && R[0].rms_px < 2, JSON.stringify(R[0].camera));
  // the floor moves with the mark (and only the floor): 1.6 m up on the symmetry plane
  assert.ok(Math.abs((R[0].camera.pos[1] - R[1].camera.pos[1]) - 1.6) < 0.15, `heights ${R.map((x) => x.camera.pos[1])}`);
  assert.match(R[1].note, /under the floor/);
});

test('check cues come back per cue, also floor line families; floor_yaw_deg is always there with ground lines', () => {
  const { pr, from } = padCues(0.4);
  const y = 6 * D2R, fl = (x, z) => [x * Math.cos(y) - z * Math.sin(y), 0, x * Math.sin(y) + z * Math.cos(y)];
  const check = [{ ground: { a: [[pr(fl(-5, 2)), pr(fl(4, 2))]], b: [[pr(fl(3, -8)), pr(fl(3, 6))]] } }, { symmetry: [{ l: pr([-2, 0.8, 3]), r: pr([2, 0.8, 3]) }] }];
  const r = fitCues({ ...from, centre: pr([0, 0, 0]), check }, W, H);
  assert.equal(r.check_px.ground.length, 2);
  assert.equal(r.check_px.symmetry.length, 1);
  assert.ok(r.check_px.rms_px < 2, JSON.stringify(r.check_px));
  assert.ok(Math.abs(r.solved.floor_yaw_deg - 6) < 1, JSON.stringify(r.solved));
  // without mirror pairs world x is floor family a: the yaw is 0 and still reported
  const { symmetry: _s, length: _l, ...noSym } = from;
  const g = fitCues({ ...noSym, length: { a: pr(fl(-6, -9)), b: pr(fl(5, -9)), metres: 11 }, check: [{ ground: { a: [[pr(fl(-5, 2)), pr(fl(4, 2))]] } }] }, W, H);
  assert.equal(g.solved.floor_yaw_deg, 0);
  assert.equal(g.check_px.ground.length, 1);
});

// ---- a tub seen through a long lens from above: little perspective, "upright" edges that lean ----------------------------
const TUB = { pos: [3.4, 1.7, -0.25], look: [0, -0.04, -0.3], fov: 15, size: [W, H] };
function tubCues(lean, which = [0, 1], noise = 0.4) {
  const pr = marker(TUB, noise, 9), seg = (a, b) => [pr(a), pr(b)];
  // edges that are almost upright (they lean out by `lean` deg, as hull sides do)
  const t = Math.tan(lean * D2R);
  const ups = [[[0.9, 0, 0.75], 0.5, 1], [[-0.7, 0.1, -0.9], 0.3, -1], [[-0.4, 0.2, 0.8], 0.25, 1], [[1.0, 0, -0.8], 0.45, -1]];
  const vertical = which.map((i) => { const [p, h, s] = ups[i]; return seg(p, [p[0], p[1] + h, p[2] + s * h * t]); });
  const P = [[0.3, 0.16, 0.03], [0.3, 0, 0]];
  const symmetry = P.map((p) => [pr([-p[0], p[1], p[2]]), pr(p)]);
  const c = camOf(TUB), rim = Array.from({ length: 12 }, (_, k) => c.project([0.3 + 0.05 * Math.cos(k * 0.5236), 0, 0.05 * Math.sin(k * 0.5236)]).slice(0, 2));
  return { pr, from: { vertical, symmetry, circle: { pts: rim }, length: { a: symmetry[1][0], b: symmetry[1][1], metres: 0.6, on: 'pair' }, centre: pr([0, 0, 0]) } };
}
const plausible = (r) => r.camera.pos[1] > 0 && r.look_down_deg > 0 && r.camera.fov >= 10 && r.camera.fov <= 90;

test('a near-orthographic image with leaning uprights: never a camera under the floor, the fov range is reported', () => {
  for (const [lean, which] of [[0, [0, 1]], [3, [0, 1]], [5, [1, 2]], [4, [0, 1, 3]], [-4, [2, 3]]]) {
    const { from } = tubCues(lean, which);
    const r = fitCues(from, W, H);
    assert.ok(r.camera.pos[1] > 0 && r.look_down_deg > 0, `lean ${lean}: camera ${r.camera.pos} look down ${r.look_down_deg}`);
    assert.ok(plausible(r) || r.confidence !== 'high', `lean ${lean}: fov ${r.camera.fov} ${r.confidence}`);
    assert.ok(Math.abs(r.look_down_deg - 27) < 12, `lean ${lean}: look down ${r.look_down_deg}`);
    // little perspective: the cues leave the fov open; the reply says so with the range and what would pin it
    assert.ok(Array.isArray(r.fov_range_deg) && r.fov_range_deg[0] < r.fov_range_deg[1], `lean ${lean}: ${JSON.stringify(r.fov_range_deg)}`);
    assert.ok(r.fov_range_deg[0] <= r.camera.fov + 1e-6 && r.camera.fov <= r.fov_range_deg[1] + 1e-6);
    if (r.fov_range_deg[1] / r.fov_range_deg[0] > 1.5) { assert.notEqual(r.confidence, 'high'); assert.match(r.note, /poorly constrained: every fov from [\d.]+ to [\d.]+ deg fits within 1 px/); assert.match(r.note, /ground|length|fit\.fov/); }
  }
});

test('two cue sets of the same image agree within the reported fov range', () => {
  const A = fitCues(tubCues(3, [0, 1]).from, W, H), B = fitCues(tubCues(3, [2, 3]).from, W, H);
  assert.ok(Math.abs(A.look_down_deg - B.look_down_deg) < 8, `look down ${A.look_down_deg} vs ${B.look_down_deg}`);
  assert.ok(A.camera.fov / B.camera.fov < 2 && B.camera.fov / A.camera.fov < 2, `fov ${A.camera.fov} vs ${B.camera.fov}`);
});

test('principal:"solve" on cues that cannot place the lens centre keeps it inside the image', () => {
  const { from } = tubCues(3, [0, 1, 3]);
  const r = fitCues({ ...from, principal: 'solve' }, W, H);
  assert.ok(Math.abs(r.camera.offset[0]) <= 1 && Math.abs(r.camera.offset[1]) <= 1, `offset ${r.camera.offset}`);
  assert.ok(r.camera.pos[1] > 0 && r.look_down_deg > 0, `camera ${r.camera.pos}`);
  assert.ok(plausible(r) || r.confidence !== 'high');
});

// ---- the same tub through a very long lens far away: almost no perspective, the mirror solution fits as well ------------
const FAR = { pos: [13.6, 6.9, -1.0], look: [0, 0.05, -0.3], fov: 4, size: [W, H] };
function farCues(seed, which) {
  const pr = marker(FAR, 0.8, seed), seg = (a, b) => [pr(a), pr(b)];
  const ups = [[[0.9, 0, 0.75], 0.25], [[-0.7, 0.1, -0.9], 0.2], [[-0.4, 0.2, 0.8], 0.25]];
  const vertical = which.map((i) => { const [p, h] = ups[i]; return seg(p, [p[0], p[1] + h, p[2]]); });
  const symmetry = [[0.3, 0.16, 0.03], [0.3, 0, 0]].map((p) => [pr([-p[0], p[1], p[2]]), pr(p)]);
  const rim = Array.from({ length: 12 }, (_, k) => pr([0.3 + 0.05 * Math.cos(k * 0.5236), 0, 0.05 * Math.sin(k * 0.5236)]));
  return { vertical, symmetry, circle: { pts: rim }, length: { a: symmetry[1][0], b: symmetry[1][1], metres: 0.6, on: 'pair' }, centre: pr([0, 0, 0]) };
}
test('almost no perspective, principal:"solve": no camera under the floor, no refusal, never high', () => {
  // before Y3: seed 20 gave a camera 1214 m under the floor (fov 0.004), seeds 2 and 14 refused the cues
  for (const [seed, which] of [[20, [0, 1, 2]], [2, [0, 1]], [14, [0, 1]], [5, [0, 1, 2]]]) {
    const r = fitCues({ ...farCues(seed, which), principal: 'solve' }, W, H);
    assert.ok(r.camera.pos[1] > 0 && Math.abs(r.look_down_deg - 26.7) < 6, `seed ${seed}: camera ${r.camera.pos} look down ${r.look_down_deg}`);
    assert.ok(Math.abs(r.camera.offset[0]) <= 1 && Math.abs(r.camera.offset[1]) <= 1, `seed ${seed}: offset ${r.camera.offset}`);
    assert.notEqual(r.confidence, 'high');
    assert.ok(r.camera.fov < 10 ? /under 10/.test(r.note) : true, r.note);
    assert.ok(Array.isArray(r.fov_range_deg));
  }
});
