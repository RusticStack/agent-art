// art_asset critique: every geometry check has a fixture that must fail and one that must pass; the
// gunship template runs every check quickly with a capped reply; style, scoring and errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { runTool, TOOLS } from '../src/mcp.js';
import { helpText } from '../src/docs.js';
import { READ_ONLY } from '../src/activity.js';
import { CHECK_IDS } from '../src/asset/critique/checks/index.js';
import { CHAR_CAP, POW } from '../src/asset/critique/index.js';
import { critiqueSpec } from '../src/asset/critique/spec.js';
import { scaleLengths, setLengths } from '../src/model/style.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-crit3d-')) });
const box = (name, at, extra = {}) => ({ type: 'box', name, w: 16, h: 16, d: 16, at, color: '#888888', ...extra });
const make = (e, name, parts, extra = {}) => e.run('model_create', { name, parts, unwrap: false, ...extra });
const crit = (e, name, a = {}) => e.run('asset_critique', { name, style: 'smooth', ...a });
const of = (r, id) => r.issues.filter((x) => x.id === id);
const near = (v, want, tol, what) => assert.ok(Math.abs(v - want) <= tol, `${what}: ${v} vs ${want} +- ${tol}`);
const hasFix = (x) => {
  assert.ok(typeof x.fix === 'string' && x.fix.length > 10, `${x.id} has a fix`);
  assert.ok(['command', 'advice', 'unverified', 'not_examined'].includes(x.fix_kind), `${x.id} fix_kind`);
  if (x.fix_kind === 'command') assert.ok(x.apply && x.apply.tool && x.apply.args, `${x.id}: a command fix has apply`);
  // only a verified command carries a runnable call
  else assert.doesNotMatch(x.fix, /art_model (update|remesh) \{/, `${x.id}: ${x.fix_kind} in words only`);
};

test('sharp_edges: an unbevelled box fails, a bevelled box passes', () => {
  const e = engine();
  make(e, 'raw', [box('A', [0, 0, 0])]);
  const r = crit(e, 'raw', { checks: ['sharp_edges'] });
  const [x] = of(r, 'sharp_edges');
  assert.ok(x, 'issue reported');
  assert.equal(x.part, 'A');
  near(x.measure.sharp_len, 12 * 16, 0.01, 'sharp length = 12 edges of 16 px');
  assert.equal(x.measure.share, 1);
  hasFix(x);
  assert.match(x.fix, /^soften the edges of "A" \(bevel 1 px\): art_model update \{name:"raw", set:\{"A":\{bevel:\d/);
  assert.equal(r.metrics.sharp_edges.share, 1);
  for (const bevel of [1, 2]) {
    make(e, `bev${bevel}`, [box('A', [0, 0, 0], { bevel })]);
    const p = crit(e, `bev${bevel}`, { checks: ['sharp_edges'] });
    assert.equal(of(p, 'sharp_edges').length, 0, `bevel ${bevel}: no sharp edges`);
    assert.equal(p.metrics.sharp_edges.share, 0);
    assert.ok(p.metrics.sharp_edges.bevelled_len > 0);
    assert.equal(p.score, 100);
  }
  // the suggested fix, applied, clears the issue
  e.run('model_update', { name: 'raw', set: { A: { bevel: Number(x.fix.match(/bevel:([\d.]+)/)[1]) } } });
  assert.equal(of(crit(e, 'raw', { checks: ['sharp_edges'] }), 'sharp_edges').length, 0, 'fix works');
});

test('sharp_edges: edges where parts meet are not judged; a smooth cylinder side is not an edge', () => {
  const e = engine();
  make(e, 'stack', [box('A', [0, 0, 0]), box('B', [0, 16, 0], { w: 8, d: 8, h: 8 })]);
  const r = crit(e, 'stack', { checks: ['sharp_edges'] });
  assert.ok(r.metrics.sharp_edges.hidden_len > 0, 'contact edges hidden');
  make(e, 'cyl', [{ type: 'cylinder', name: 'C', r: 8, h: 16, segments: 8, color: '#888888' }]);
  const c = crit(e, 'cyl', { checks: ['sharp_edges'] });
  assert.ok(c.metrics.sharp_edges.hard_len < 2 * 16 * 8 + 1, 'only the two rims are hard (no side seams)');
  const [x] = of(c, 'sharp_edges');
  assert.match(x.fix, /type:"revolve", profile:\[\[0,0\],/, 'cylinder fix: chamfered revolve profile today');
});

test('interpenetration: boxes overlapping 4 px fail, touching boxes pass; cutters are not flagged; merge:true is judged on its geometry', () => {
  const e = engine();
  // (bevelled: with P0.1's prop viewing distance a sharp 28 px union would be a sharp error, which the
  // judge rightly refuses; this test is about the overlap)
  make(e, 'ov', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [12, 0, 0], { bevel: 1 })]);
  const r = crit(e, 'ov', { checks: ['interpenetration'] });
  const [x] = of(r, 'interpenetration');
  assert.ok(x, 'overlap reported');
  assert.deepEqual([...x.parts].sort(), ['A', 'B']);
  near(x.measure.depth, 4, 0.3, 'depth');
  assert.equal(x.measure.axis, 'x');
  near(x.measure.volume, 4 * 16 * 16, 80, 'volume');
  hasFix(x);
  // a clip (4 px of 16: no shallow graze) is joined, never shoved 25% (review 4 #6), verified first
  assert.equal(x.measure.kind, 'clip');
  assert.equal(x.fix_kind, 'command');
  assert.deepEqual(x.apply.args.set, { B: { boolean: 'union', target: 'A' } });
  assert.match(x.fix, /^"B" clips into "A": join them: art_model update/);
  e.run('model_update', x.apply.args);
  assert.equal(crit(e, 'ov').score, x.verified.score_after, 'the verified score is what a re-critique shows');
  const joined = crit(e, 'ov', { checks: ['interpenetration', 'floating'] });
  assert.equal(joined.issues.length, 0, `union fix: ${JSON.stringify(joined.issues)}`);
  make(e, 'ov2', [box('A', [0, 0, 0]), box('B', [12, 0, 0], { boolean: 'union', target: 'A' })]);
  assert.equal(of(crit(e, 'ov2', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'union fix');
  make(e, 'touch', [box('A', [0, 0, 0]), box('B', [16, 0, 0])]);
  assert.equal(of(crit(e, 'touch', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'touching is fine');
  make(e, 'sink', [box('A', [0, 0, 0]), box('B', [15.8, 0, 0])]);
  assert.equal(of(crit(e, 'sink', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'a 0.2 px designed sink is below the tolerance');
  make(e, 'cut', [box('A', [0, 0, 0]), box('C', [8, 4, 0], { w: 8, h: 8, d: 20, boolean: 'subtract' })]);
  assert.equal(of(crit(e, 'cut', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'a consumed cutter is not a part');
  // merge:true only drops the faces where parts touch: an overlap stays an overlap (review 3 H1)
  make(e, 'merged', [box('A', [0, 0, 0]), box('B', [12, 0, 0])], { merge: true });
  const m = crit(e, 'merged', { checks: ['interpenetration'] });
  assert.deepEqual(m.checked, ['interpenetration']);
  assert.match(of(m, 'interpenetration')[0].message, /merge:true only drops the faces where parts touch/);
  // touching merged boxes: the shared faces are dropped, the union is sealed (not open, no overlap)
  make(e, 'mtouch', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [16, 0, 0], { bevel: 1 })], { merge: true });
  const mt = crit(e, 'mtouch');
  assert.equal(mt.verdict, 'pass', JSON.stringify(mt.issues));
});

test('floating: a part 6 px from everything fails, a part resting on another passes; lights may float', () => {
  const e = engine();
  make(e, 'flo', [box('A', [0, 0, 0]), box('B', [22, 0, 0])]);
  const r = crit(e, 'flo', { checks: ['floating'] });
  const [x] = of(r, 'floating');
  assert.ok(x);
  assert.equal(x.part, 'B', 'the smaller group floats');
  near(x.measure.gap, 6, 0.01, 'gap');
  assert.deepEqual(x.measure.direction.map(Math.round), [-1, 0, 0]);
  assert.equal(x.severity, 'error');
  hasFix(x);
  assert.match(x.fix, /set:\{"B":\{at:\[16,0,0\]\}\}/, 'the move closes the gap');
  e.run('model_update', { name: 'flo', set: { B: { at: [16, 0, 0] } } });
  assert.equal(crit(e, 'flo', { checks: ['floating'] }).issues.length, 0, 'fix works');
  make(e, 'near', [box('A', [0, 0, 0]), box('B', [16.25, 0, 0])]);
  assert.equal(of(crit(e, 'near', { checks: ['floating'] }), 'floating')[0].severity, 'warning', 'a gap under twice the contact distance is a warning');
  make(e, 'rest', [box('A', [0, 0, 0]), box('B', [0, 16, 0], { w: 8, h: 8, d: 8 }), { type: 'light', at: [0, 80, 0] }, { type: 'marker', kind: 'spawn', at: [50, 0, 0] }]);
  const p = crit(e, 'rest', { checks: ['floating'] });
  assert.equal(of(p, 'floating').length, 0);
  assert.equal(p.metrics.floating.groups, 1);
});

test('z_fighting: coplanar faces offset 0 fail, offset 1 px pass', () => {
  const e = engine();
  const plate = (y) => ({ type: 'box', name: 'P', w: 8, h: 1, d: 8, at: [0, y, 0], color: '#444444' });
  make(e, 'zf', [box('A', [0, 0, 0]), plate(15)]);
  const r = crit(e, 'zf', { checks: ['z_fighting'] });
  const [x] = of(r, 'z_fighting');
  assert.ok(x);
  assert.deepEqual([...x.parts].sort(), ['A', 'P']);
  near(x.measure.area, 64, 0.01, 'overlap area 8 x 8');
  assert.equal(x.measure.facing, 'same');
  hasFix(x);
  assert.match(x.fix, /set:\{"P":\{at:\[0,15\.\d+,0\]\}\}/, 'offset the plate up');
  make(e, 'zf1', [box('A', [0, 0, 0]), plate(16)]);
  const p = crit(e, 'zf1', { checks: ['z_fighting'] });
  assert.equal(of(p, 'z_fighting').length, 0, 'resting plate: back-to-back contact faces are hidden');
});

test('open_mesh: a hull with an opening fails, a closed hull passes', () => {
  const e = engine();
  const hull = (caps) => ({ type: 'hull', name: 'H', length: 96, width: 32, height: 24, color: '#888888', ...(caps === undefined ? {} : { caps }) });
  make(e, 'open', [hull(false)]);
  const r = crit(e, 'open', { checks: ['open_mesh'] });
  const [x] = of(r, 'open_mesh');
  assert.ok(x);
  assert.equal(x.part, 'H');
  assert.ok(x.measure.open_edges > 0 && x.measure.open_len > 10, JSON.stringify(x.measure));
  hasFix(x);
  // caps:true closes the hull but leaves sharp cap rims (a new sharp_edges issue): not a verified
  // command; the advice says what was tried
  assert.equal(x.fix_kind, 'advice');
  assert.match(x.fix, /close the ends of "H" with caps: sharp_edges of H would appear/);
  assert.doesNotMatch(x.fix, /art_model update/, 'a refused call is never in the advice');
  make(e, 'closed', [hull()]);
  const p = crit(e, 'closed', { checks: ['open_mesh'] });
  assert.equal(of(p, 'open_mesh').length, 0, JSON.stringify(p.issues));
  assert.equal(p.metrics.open_mesh.closed, 1);
  // a tube standing on a box: capping it closes it, but its top rim is then a razor-sharp edge of the
  // tube (judged per part since review 3: the box no longer dilutes it) and tubes take no bevel yet:
  // advice saying what was tried
  make(e, 'tube', [box('A', [0, 0, 0], { bevel: 1 }), { type: 'tube', name: 'T', from: [0, 16, 0], to: [0, 30, 0], r: 3, caps: false, color: '#888888' }]);
  const t = of(crit(e, 'tube', { checks: ['open_mesh'] }), 'open_mesh')[0];
  assert.equal(t.fix_kind, 'advice', t.fix);
  assert.match(t.fix, /close the ends of "T" with caps: sharp_edges of T would appear/);
});

test('pixel style: geometry issues are info and do not lower the score; smooth scores them', () => {
  const e = engine();
  make(e, 'ov', [box('A', [0, 0, 0]), box('B', [12, 0, 0]), box('F', [60, 0, 0])]);
  const px = e.run('asset_critique', { name: 'ov' });
  assert.equal(px.style, 'pixel', 'no style = pixel');
  assert.ok(px.issues.length >= 3);
  assert.ok(px.issues.every((x) => x.severity === 'info'), 'info only');
  assert.equal(px.score, null, 'pixel geometry is not scored');
  assert.equal(px.scored, false);
  assert.equal(px.verdict, 'not_scored');
  assert.match(px.next, /style:"smooth"/);
  const sm = crit(e, 'ov');
  assert.equal(sm.style, 'smooth');
  assert.ok(sm.score < 100 && sm.issues.some((x) => x.severity === 'error'));
  assert.equal(sm.verdict, 'fail');
  assert.match(sm.next, /^Apply the first fix \(verified: score \d+ -> \d+\), then re-run: /);
});

test('score: fixing an issue raises it (monotonic)', () => {
  const e = engine();
  const s = (parts) => { make(e, 'm', parts, { overwrite: true }); return crit(e, 'm').score; };
  const bevel = { bevel: 1 };
  const overlapping = s([box('A', [0, 0, 0], bevel), box('B', [12, 0, 0], bevel)]);
  const touching = s([box('A', [0, 0, 0], bevel), box('B', [16, 0, 0], bevel)]);
  assert.ok(touching > overlapping, `${touching} > ${overlapping}`);
  const floating = s([box('A', [0, 0, 0], bevel), box('B', [22, 0, 0], bevel)]);
  assert.ok(touching > floating, `${touching} > ${floating}`);
  const sharp = s([box('A', [0, 0, 0]), box('B', [16, 0, 0])]);
  const half = s([box('A', [0, 0, 0]), box('B', [16, 0, 0], bevel)]);
  assert.ok(sharp < half && half < touching, `sharp ${sharp} < half ${half} < bevelled ${touching}`);
  assert.equal(touching, 100);
});

// ---------- third review (C:\dev-overflow\claude-tmp\p06-review3): M2 + M3, the score ----------

test('review 3 M2/M3: adding a defect never raises the score, fixing one never lowers it (random add / fix sequences)', () => {
  const e = engine();
  // a bevelled deck with 6 slots; a defect sits in its own slot, so defects do not touch each other
  const deck = box('deck', [0, 0, 0], { w: 96, h: 8, d: 32, bevel: 1 });
  const slot = (i) => -40 + 16 * i;
  const DEFECTS = {
    sharp: (i) => box(`d${i}`, [slot(i), 8, 0], { w: 6, h: 6, d: 6, bevel: 0 }),
    overlap: (i) => box(`d${i}`, [slot(i), 6, 0], { w: 6, h: 6, d: 6, bevel: 0.5 }),
    float: (i) => box(`d${i}`, [slot(i), 11, 0], { w: 6, h: 6, d: 6, bevel: 0.5 }),
    zfight: (i) => ({ type: 'plane', name: `d${i}`, w: 6, h: 6, at: [slot(i), 8, 0], facing: 'up', color: '#ff0000' }),
    clip: (i) => box(`d${i}`, [slot(i) + 3, 7.5, 13], { w: 6, h: 6, d: 8, bevel: 0.5, rotate: [0, 20, 0] }),
  };
  const kinds = Object.keys(DEFECTS);
  let seed = 12345;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let run = 0; run < 3; run++) {
    const present = new Map();
    const score = () => { make(e, 'p', [deck, ...[...present].map(([i, k]) => DEFECTS[k](i))], { overwrite: true }); return crit(e, 'p'); };
    let last = score();
    assert.equal(last.score, 100);
    for (let step = 0; step < 14; step++) {
      const free = [0, 1, 2, 3, 4, 5].filter((i) => !present.has(i));
      const add = free.length && (rand() < 0.6 || !present.size);
      let what;
      if (add) { const i = free[Math.floor(rand() * free.length)], k = kinds[Math.floor(rand() * kinds.length)]; present.set(i, k); what = `add ${k} at ${i}`; } else { const i = [...present.keys()][Math.floor(rand() * present.size)]; what = `fix ${present.get(i)} at ${i}`; present.delete(i); }
      const r = score();
      if (add) assert.ok(r.score < last.score, `run ${run} step ${step} ${what}: ${last.score} -> ${r.score}`);
      else assert.ok(r.score > last.score, `run ${run} step ${step} ${what}: ${last.score} -> ${r.score}`);
      assert.equal(r.verdict === 'pass', present.size === 0, `run ${run} step ${step}: ${r.verdict} with ${present.size} defects`);
      last = r;
    }
  }
});

test('review 3 M2/M3: per-part sharpness (no dilution), verdict by the worst issue, progress every round, templates not 0', () => {
  const e = engine();
  const s = (n, parts) => { make(e, n, parts); return crit(e, n); };
  const nb = { bevel: 0 };
  const base = [box('A', [0, 0, 0], { w: 32, h: 8, d: 32, ...nb }), box('B', [0, 8, 0], { w: 8, h: 8, d: 8, ...nb })];
  const m0 = s('m0', base);
  // the reviewer's score5.mjs: a big bevelled box on top used to turn fail/65 into pass/100
  const m1 = s('m1', [...base, box('C', [0, 16, 0], { w: 40, h: 40, d: 40, bevel: 4 })]);
  assert.notEqual(m1.verdict, 'pass');
  assert.deepEqual(of(m1, 'sharp_edges').map((x) => x.part).sort(), ['A', 'B'], 'A and B stay sharp: other parts do not dilute them');
  assert.ok(m1.score <= m0.score, `${m1.score} <= ${m0.score}`);
  // a floating bevelled box used to RAISE the score 65 -> 85
  const m3 = s('m3', [...base, box('C', [200, 0, 0], { w: 60, h: 60, d: 60, bevel: 6 })]);
  assert.ok(m3.score < m0.score, `floating box: ${m0.score} -> ${m3.score}`);
  // five overlaps: the score keeps falling (no 35-point cap per check)
  const ov = (n) => [box('A', [0, 0, 0], { w: 64, h: 8, d: 8 }), ...Array.from({ length: n }, (_, i) => box(`o${i}`, [-24 + i * 12, 6, 0], { w: 4, h: 4, d: 4, bevel: 0.5 }))];
  const scores = [1, 2, 3, 4, 5].map((n) => s(`ov${n}`, ov(n)).score);
  for (let k = 1; k < scores.length; k++) assert.ok(scores[k] < scores[k - 1], `overlaps: ${scores.join(' -> ')}`);
  // the verdict follows the worst issue: one warning is needs_work whatever the score
  const w = s('w1', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [16.25, 0, 0], { bevel: 1 })]);
  assert.equal(of(w, 'floating')[0].severity, 'warning');
  assert.equal(w.verdict, 'needs_work');
  assert.ok(w.score >= 90);
  // progress: per check counts every round, and what changed since the last critique
  make(e, 'pg', base, { overwrite: true });
  const p1 = crit(e, 'pg');
  assert.deepEqual(p1.progress.sharp_edges.issues, 2);
  e.run('model_update', { name: 'pg', set: { B: { bevel: 1 } } });
  const p2 = crit(e, 'pg');
  assert.equal(p2.progress.sharp_edges.issues, 1);
  assert.match(p2.next, /^Since the last critique: sharp_edges 2 -> 1 \(sharp_len \d+(\.\d+)? -> \d+(\.\d+)?\)\. /);
});

test('gunship: every check runs in a few seconds with a capped, sane report', () => {
  const e = engine();
  e.run('model_create', { name: 'g', template: 'gunship' });
  for (const style of ['pixel', 'smooth']) {
    const t0 = performance.now();
    // (one deadline covers the build and the setup too; the suite runs test files in parallel and other
    // work may load the machine, so the budget is 30 s: alone the checks take ~1.6 s; the deadline holds
    // to about 10%)
    const r = e.run('asset_critique', { name: 'g', style, budget_ms: 30000 });
    const ms = performance.now() - t0;
    assert.ok(ms < 33000, `${style}: ${Math.round(ms)} ms`);
    assert.deepEqual(r.checked, CHECK_IDS, `${style}: all checks ran (skipped ${JSON.stringify(r.skipped)})`);
    assert.equal(r.class, 'vehicle_small', 'P0.1 class names (the gunship template is a small vehicle)');
    for (const id of CHECK_IDS) assert.ok(typeof r.metrics[id].ms === 'number');
    const size = JSON.stringify(r).length;
    assert.ok(size <= CHAR_CAP, `${style}: reply ${size} chars`);
    assert.ok(r.issues.length > 3 && r.more, 'capped with a count of the rest');
    for (const x of r.issues) {
      hasFix(x);
      assert.ok(['error', 'warning', 'info'].includes(x.severity));
      assert.ok(x.part !== undefined || x.parts, 'names a part');
      assert.ok(x.measure && Object.values(x.measure).some((v) => typeof v === 'number'));
    }
    // labels of assembly parts point at a stored part
    const stored = JSON.parse(fs.readFileSync(path.join(e.home, 'models', 'g.json'), 'utf8')).parts;
    for (const x of r.issues.filter((y) => y.id !== 'kit_internal')) for (const l of [].concat(x.part ?? x.parts)) {
      const src = String(l).split('/')[0];
      assert.ok(stored.some((p, i) => String(i) === src || p.name === src || String(l).startsWith(`${p.name}.`) || p.name === l) || /^[a-z_]+\./.test(String(l)), `label ${l}`);
    }
    if (style === 'pixel') { assert.equal(r.score, null); assert.equal(r.verdict, 'not_scored'); assert.ok(r.issues.every((x) => x.severity === 'info')); }
    else assert.ok(r.score < 100);
    const full = e.run('asset_critique', { name: 'g', style, full: true, checks: ['floating'] });
    assert.ok(full.issues.length >= r.issues.filter((x) => x.id === 'floating').length);
    assert.ok(!full.more);
  }
});

test('limits: a check above max_triangles is skipped with the reason', () => {
  const e = engine();
  make(e, 'ov', [box('A', [0, 0, 0]), box('B', [12, 0, 0])]);
  const r = crit(e, 'ov', { max_triangles: 10 });
  assert.equal(r.checked.length, 0);
  assert.equal(r.skipped.length, CHECK_IDS.length);
  assert.match(r.skipped[0].why, /24 triangles > limit 10 \(art_asset critique \{max_triangles\} raises it/);
  // checks that did not run: no score, verdict incomplete, next names them and how to run them
  assert.equal(r.verdict, 'incomplete');
  assert.equal(r.score, null);
  assert.deepEqual(r.incomplete, CHECK_IDS);
  assert.match(r.next, /^Not finished: sharp_edges \(over max_triangles 10\)/);
  assert.match(r.next, /art_asset \{action:"critique", name:"ov", checks:\["sharp_edges",.*max_triangles:1000\}/);
  for (const max_triangles of [1, 23]) {
    const x = crit(e, 'ov', { max_triangles });
    assert.equal(x.verdict, 'incomplete', `max_triangles ${max_triangles}`);
    assert.equal(x.score, null);
    assert.doesNotMatch(x.next, /clean/);
  }
  // a time-budget stop is incomplete too (partial_score keeps what ran)
  e.run('model_create', { name: 'g', template: 'gunship' });
  const b = crit(e, 'g', { budget_ms: 100, checks: ['interpenetration'] });
  if ((b.incomplete || []).includes('interpenetration')) {
    assert.equal(b.verdict, 'incomplete');
    assert.equal(b.score, null);
    // a partial score only for checks that ran (here none may have: the budget covers the build too)
    assert.equal(typeof b.partial_score, b.checked.length ? 'number' : 'undefined');
    // (never a budget below the default, 8000 ms)
    assert.match(b.next, /interpenetration \(stopped at budget_ms 100\).*budget_ms:8000/);
  }
});

test('art_asset tool: registered, typed, helpful errors, help topic', async () => {
  const t = TOOLS.find((x) => x.name === 'art_asset');
  assert.ok(t);
  assert.deepEqual(t.inputSchema.properties.action.enum, ['critique', 'allow', 'options', 'design', 'vary', 'dress']); // A1 added options / design / vary, E5 dress
  assert.ok(READ_ONLY.has('asset_critique'));
  assert.ok(!READ_ONLY.has('asset_allow'), 'allow writes the model');
  const e = engine();
  const call = async (op, a) => e.run(op, a);
  make(e, 'ov', [box('A', [0, 0, 0]), box('B', [12, 0, 0])]);
  const out = await runTool('art_asset', { action: 'critique', name: 'ov', checks: ['floating'] }, call);
  assert.equal(JSON.parse(out[0].text).model, 'ov');
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', checks: ['nope'] }, call), /unknown check "nope" \(checks: sharp_edges, interpenetration, floating, z_fighting, open_mesh\)/);
  await assert.rejects(runTool('art_asset', { action: 'polish', name: 'ov' }, call), /unknown action "polish" \(actions: critique, allow, options, design, vary, dress\)/);
  await assert.rejects(runTool('art_asset', { action: 'reference', name: 'ov' }, call), /"reference" is planned/);
  await assert.rejects(runTool('art_asset', { name: 'ov' }, call), /action is required \(actions: critique, allow, options, design, vary, dress\)/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', parts: [] }, call), /unknown argument "parts" \(critique takes: name, checks, full, offset, part, style, class, max_triangles, budget_ms, plan\)/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', part: 'Q' }, call), /no part "Q" in "ov" \(parts: A, B\)/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', offset: -1 }, call), /offset/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', class: 'spaceship' }, call), /unknown class "spaceship" \(classes: fp_weapon, hero_prop, prop, character, vehicle_small, vehicle_large, structure, interior\)/);
  // the older class names still work (aliases of the P0.1 classes)
  assert.equal(e.run('asset_critique', { name: 'ov', class: 'ship', checks: ['floating'] }).class, 'vehicle_small');
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', style: 'hd' }, call), /style must be "pixel"\|"smooth"/);
  await assert.rejects(runTool('art_asset', { action: 'critique' }, call), /critique needs name/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'nope' }, call), /No model "nope"/);
  const help = helpText({ topic: 'asset' });
  for (const id of CHECK_IDS) assert.match(help, new RegExp(`- ${id}: `), `help documents ${id}`);
  assert.match(help, /SCORE: each issue weighs/);
  assert.match(help, /px for pixel models \(scale px per metre, 32 by default\), metres for style:"smooth" models/, 'the unit rule as it is');
});

test('spec: thresholds follow class and style (pixel px, 32 px = 1 m)', () => {
  const a = critiqueSpec({ name: 'x' });
  assert.equal(a.style, 'pixel'); assert.equal(a.class, 'prop'); assert.equal(a.unit, 'px');
  assert.equal(critiqueSpec({ template: 'gunship' }).class, 'vehicle_small');
  assert.equal(critiqueSpec({ template: 'hauler' }).class, 'vehicle_large');
  assert.equal(critiqueSpec({ weapon: true }).class, 'fp_weapon');
  assert.equal(critiqueSpec({ class: 'fighter' }).class, 'vehicle_small', 'an older name maps to its P0.1 class');
  // a smooth model is read in metres, critiqued in internal units (32 per metre): the reply says m
  const sm = critiqueSpec({ style: 'smooth' });
  assert.equal(sm.unit, 'm'); assert.equal(sm.units_per_metre, 32); assert.equal(sm.out, 1 / 32);
  assert.equal(critiqueSpec({}, { style: 'smooth' }).unit, 'px', 'judging a pixel model as smooth keeps px');
  // a pixel model at 512 px per metre: the same metres, more px
  assert.equal(critiqueSpec({ scale: 512 }).contact, 16 * critiqueSpec({}).contact);
  // P0.1's class numbers: crease angle and bevel width
  assert.equal(critiqueSpec({ class: 'character' }).crease_angle, 40);
  assert.equal(critiqueSpec({ class: 'fp_weapon' }).bevel_width, 0.0008 * 32);
  assert.ok(critiqueSpec({ class: 'vehicle_small' }).interpen > critiqueSpec({ class: 'fp_weapon' }).interpen);
});

// ---------- review fixes: per-part sets after booleans, exact contact tests, fixes that converge ----------

test('booleans: a cutter\'s hole walls belong to its target (closed, not open); a pin in the hole is not an overlap', () => {
  const e = engine();
  const cut = (extra = []) => [box('A', [0, 0, 0], { w: 32, h: 16, d: 32, bevel: 1 }), { type: 'cylinder', name: 'H', r: 4, h: 40, at: [0, -12, 0], segments: 12, boolean: 'subtract', target: 'A', color: '#888888' }, ...extra];
  make(e, 'cut', cut());
  const r = crit(e, 'cut', { checks: ['open_mesh', 'sharp_edges'] });
  assert.equal(of(r, 'open_mesh').length, 0, JSON.stringify(of(r, 'open_mesh')));
  assert.equal(r.metrics.open_mesh.closed, 1);
  // a pin filling the hole exactly (coincident walls) touches; it does not overlap
  make(e, 'pin', cut([{ type: 'cylinder', name: 'P', r: 4, h: 40, at: [0, -12, 0], segments: 12, color: '#888888' }]));
  const p = crit(e, 'pin', { checks: ['interpenetration', 'floating'] });
  assert.equal(p.issues.length, 0, JSON.stringify(p.issues));
});

test('floating: exact contact (an edge resting on a face, crossing shells) is attached; never floating and overlapping at once', () => {
  const e = engine();
  // a 45 deg box resting on its edge exactly on top of A (pivot at its centre: the low edge is 4 sqrt 2 below it)
  make(e, 'edge', [box('A', [0, 0, 0]), box('B', [0, 16 + 4 * Math.SQRT2 - 4, 0], { w: 8, h: 8, d: 32, rotate: [0, 0, 45], pivot: [0, 4, 0] })]);
  const ed = crit(e, 'edge', { checks: ['floating', 'interpenetration'] });
  assert.equal(ed.issues.length, 0, JSON.stringify(ed.issues));
  // a beam through a box and an uncapped tube through a box overlap; they do not float
  make(e, 'beam', [box('A', [0, 0, 0]), box('B', [0, 6, 0], { w: 48, h: 4, d: 4 })]);
  make(e, 'tube', [box('A', [0, 0, 0]), { type: 'tube', name: 'T', from: [-16, 8, 0], to: [16, 8, 0], r: 2, caps: false, color: '#888888' }]);
  for (const n of ['beam', 'tube']) {
    const r = crit(e, n, { checks: ['floating', 'interpenetration'] });
    assert.equal(of(r, 'floating').length, 0, `${n}: ${JSON.stringify(r.issues)}`);
    assert.equal(of(r, 'interpenetration').length, 1, `${n} overlaps`);
  }
});

test('interpenetration: the move clears contained and nicking parts and lands in contact', () => {
  const e = engine();
  // a contained box: no short move, both opaque and free: the union, saying what it does
  make(e, 'in', [box('A', [0, 0, 0], { w: 32, h: 32, d: 32 }), box('B', [8, 8, 0], { w: 8, h: 8, d: 8 })]);
  const [x] = of(crit(e, 'in', { checks: ['interpenetration'] }), 'interpenetration');
  assert.equal(x.measure.contained, true);
  assert.deepEqual(x.apply.args.set, { B: { boolean: 'union', target: 'A' } });
  assert.match(x.fix, /"B" stops being a separate part/);
  // the same in glass: never a union (it would strip the walls); glass wholly inside an opaque part
  // cannot be seen (hidden by visibility): advice
  make(e, 'gl', [box('A', [0, 0, 0], { w: 32, h: 32, d: 32 }), box('B', [8, 8, 0], { w: 8, h: 8, d: 8, glass: true })]);
  const [g] = of(crit(e, 'gl', { checks: ['interpenetration'] }), 'interpenetration');
  assert.equal(g.fix_kind, 'advice');
  assert.match(g.message, /see-through "B" is wholly inside opaque "A", so it cannot be seen/);
  // a rotated beam nicking a bar: moved to contact, no gap left behind (no floating)
  make(e, 'nick', [box('A', [0, 0, 0], { w: 40, h: 8, d: 8 }), box('B', [24, 0, 0], { w: 40, h: 4, d: 4, rotate: [0, 0, 30] })]);
  const [n] = of(crit(e, 'nick', { checks: ['interpenetration'] }), 'interpenetration');
  assert.equal(n.fix_kind, 'command');
  assert.deepEqual(Object.keys(n.apply.args.set), ['B'], 'the thin rotated beam moves (shell volume, not box volume)');
  assert.ok(n.measure.clear_move < 3, `short move: ${n.measure.clear_move}`);
  e.run('model_update', n.apply.args);
  const nk = crit(e, 'nick', { checks: ['interpenetration', 'floating'] });
  assert.equal(nk.issues.length, 0, JSON.stringify(nk.issues));
});

test('copies: mirror copies are judged one by one; a floating pair moves back through its mirror; self overlaps are reported', () => {
  const e = engine();
  make(e, 'mir', [box('A', [0, 0, 0], { bevel: 1 }), box('W', [14, 0, 0], { w: 4, h: 4, d: 4, bevel: 0.5, mirror: 'x' })]);
  const r = crit(e, 'mir', { checks: ['floating'] });
  const fl = of(r, 'floating');
  assert.equal(fl.length, 2, 'each mirror copy floats');
  assert.equal(r.metrics.floating.shells, 3);
  for (const x of fl) assert.deepEqual(x.apply.args.set, { W: { at: [10, 0, 0] } }, 'one move, measured on either copy, closes both gaps');
  e.run('model_update', fl[0].apply.args);
  assert.equal(crit(e, 'mir', { checks: ['floating'] }).issues.length, 0);
  // a part across its own mirror plane: its copies overlap each other
  make(e, 'self', [box('M', [4, 0, 0], { w: 16, h: 4, d: 4, mirror: 'x' })]);
  const s = crit(e, 'self', { checks: ['interpenetration'] });
  const [x] = of(s, 'interpenetration');
  assert.ok(x, JSON.stringify(s));
  assert.equal(x.part, 'M');
  assert.equal(x.severity, 'warning');
  assert.equal(s.metrics.interpenetration.copies_compared, 1);
  e.run('model_update', x.apply.args);
  assert.equal(of(crit(e, 'self', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'moved off the plane');
  // (bevelled: a single unbevelled box would show sharp edges the coincident copies hid, and the
  // verification would rightly refuse the edit)
  make(e, 'same', [box('M', [0, 0, 0], { w: 16, h: 4, d: 4, mirror: 'x', bevel: 0.5 })]);
  const [c] = of(crit(e, 'same', { checks: ['interpenetration'] }), 'interpenetration');
  assert.deepEqual(c.apply.args.set, { M: { mirror: null } }, 'coincident copies: drop the mirror');
});

test('z_fighting: the offset sits strictly between the z-fight and contact distances for every class', async () => {
  const { CLASSES } = await import('../src/asset/critique/spec.js');
  for (const cls of CLASSES) for (const def of [{}, { style: 'smooth' }]) for (const diag of [0, 50, 5000]) {
    const s = critiqueSpec(def, { class: cls, style: 'smooth', diag });
    const step = s.unit === 'm' ? 1e-5 : 1e-3;
    assert.ok(s.zfight + step < s.zfight_offset && s.zfight_offset < s.contact - step, `${cls} ${s.unit} diag ${diag}: ${s.zfight} < ${s.zfight_offset} < ${s.contact}`);
  }
});

test('sharp_edges: the cone fix clears its own check (chamfer at every turn over 58 deg); a prism is advice', () => {
  const e = engine();
  make(e, 'cone', [{ type: 'cone', name: 'K', r: 8, h: 16, segments: 12, color: '#888888' }]);
  const [x] = of(crit(e, 'cone', { checks: ['sharp_edges'] }), 'sharp_edges');
  assert.equal(x.fix_kind, 'command');
  e.run('model_update', x.apply.args);
  const r = crit(e, 'cone', { checks: ['sharp_edges'] });
  assert.equal(of(r, 'sharp_edges').length, 0, JSON.stringify(r));
  make(e, 'pr', [{ type: 'prism', name: 'P', r: 8, h: 16, color: '#888888' }]);
  const [p] = of(crit(e, 'pr', { checks: ['sharp_edges'] }), 'sharp_edges');
  assert.equal(p.fix_kind, 'advice');
  assert.equal(p.apply, undefined);
});

// convergence: the corpus driven through the fix loop (test/fixtures/critique3d-run.js says what is checked)
test('convergence: the first corpus (12 + review 2 + neighbourhoods): every command re-checked, design kept, expected outcomes, oracle on every verdict', async (t) => {
  const { MODELS, REVIEW2, NEIGHBOURS, SUBMODELS, EXPECT, EXPECT_PASSES } = await import('./fixtures/critique3d-corpus.js');
  const { runCorpus } = await import('./fixtures/critique3d-run.js');
  const e = engine();
  for (const [n, p] of Object.entries(SUBMODELS)) make(e, n, p);
  const corpus = { ...MODELS, ...REVIEW2, ...NEIGHBOURS };
  assert.ok(Object.keys(corpus).length >= 54, `corpus ${Object.keys(corpus).length} models`);
  const res = await runCorpus(e, corpus, { expect: EXPECT, recheckAll: true });
  t.diagnostic(`${res.table.length} models, ${res.commands} commands re-checked, ${res.passes} of ${res.table.length} reach pass\n${res.table.join('\n')}`);
  assert.deepEqual(res.fails, []);
  for (const n of Object.keys(corpus)) assert.ok(EXPECT[n], `${n} has an expected outcome`);
  assert.ok(res.passes >= EXPECT_PASSES.first, `${res.passes} of ${res.table.length} reach pass (expected at least ${EXPECT_PASSES.first})`);
});

test('convergence: the third review corpus (57 models a weak model would write): design kept, expected outcomes, oracle on every verdict', async (t) => {
  const { REVIEW3, SUBMODELS3, EXPECT, EXPECT_PASSES } = await import('./fixtures/critique3d-corpus.js');
  const { runCorpus } = await import('./fixtures/critique3d-run.js');
  const e = engine();
  for (const [n, p] of Object.entries(SUBMODELS3)) make(e, n, p);
  assert.ok(Object.keys(REVIEW3).length >= 56, `corpus ${Object.keys(REVIEW3).length} models`);
  const res = await runCorpus(e, REVIEW3, { expect: EXPECT });
  t.diagnostic(`${res.table.length} models, ${res.commands} commands applied, ${res.passes} of ${res.table.length} reach pass\n${res.table.join('\n')}`);
  assert.deepEqual(res.fails, []);
  for (const n of Object.keys(REVIEW3)) assert.ok(EXPECT[n], `${n} has an expected outcome`);
  assert.ok(res.passes >= EXPECT_PASSES.third, `${res.passes} of ${res.table.length} reach pass (expected at least ${EXPECT_PASSES.third})`);
});

test('convergence: the fourth review corpus (rig parts, arrays, intended floating): the rig rule, design kept, expected outcomes', async (t) => {
  const { REVIEW4, SUBMODELS4, EXPECT, EXPECT_PASSES } = await import('./fixtures/critique3d-corpus.js');
  const { runCorpus } = await import('./fixtures/critique3d-run.js');
  const e = engine();
  for (const [n, p] of Object.entries(SUBMODELS4)) make(e, n, p);
  const res = await runCorpus(e, REVIEW4, { expect: EXPECT });
  t.diagnostic(`${res.table.length} models, ${res.commands} commands applied, ${res.passes} of ${res.table.length} reach pass\n${res.table.join('\n')}`);
  assert.deepEqual(res.fails, []);
  for (const n of Object.keys(REVIEW4)) assert.ok(EXPECT[n], `${n} has an expected outcome`);
  assert.ok(res.passes >= EXPECT_PASSES.fourth, `${res.passes} of ${res.table.length} reach pass (expected at least ${EXPECT_PASSES.fourth})`);
});

test('convergence: a deliberately broken critique fails the corpus (mutation check)', async () => {
  const { MODELS, REVIEW2, NEIGHBOURS, REVIEW3, SUBMODELS, SUBMODELS3, EXPECT } = await import('./fixtures/critique3d-corpus.js');
  const { runCorpus } = await import('./fixtures/critique3d-run.js');
  const { HOOKS } = await import('../src/asset/critique/hooks.js');
  const all = { ...MODELS, ...REVIEW2, ...NEIGHBOURS, ...REVIEW3 };
  // a few models of each kind of fix: moves, unions, floating, z-fighting, bevels, small gaps and sinks
  const only = ['overlap_3px', 'chain4', 'mirrored', 'tower_gap', 'arrayed', 'beam_through', 'plane_flush', 'sharp_unbevelled', 'nicking', 'zclose', 'tower_stack', 'crate_handles'];
  try {
    for (const mutant of ['no_verify', 'judge_true', 'short_moves', 'blind']) {
      const e = engine();
      for (const [n, p] of Object.entries({ ...SUBMODELS, ...SUBMODELS3 })) make(e, n, p);
      HOOKS.mutant = mutant;
      const res = await runCorpus(e, all, { expect: EXPECT, only, maxRounds: 10 });
      assert.ok(res.fails.length > 0, `mutant ${mutant}: the corpus still passes`);
    }
    // a judge that matches issues by part label only (not per copy) lets the antenna bevel of
    // ship_ribs through although copy 2's gap grows 9.8%: only the per-copy growth check catches it
    const { REVIEW4, SUBMODELS4 } = await import('./fixtures/critique3d-corpus.js');
    const e4 = engine();
    for (const [n, p] of Object.entries(SUBMODELS4)) make(e4, n, p);
    HOOKS.mutant = null;
    const clean = await runCorpus(e4, REVIEW4, { expect: EXPECT, only: ['ship_ribs'] });
    assert.deepEqual(clean.fails, [], 'ship_ribs passes with the real judge');
    HOOKS.mutant = 'label_judge';
    const mut = await runCorpus(e4, REVIEW4, { expect: EXPECT, only: ['ship_ribs'] });
    assert.ok(mut.fails.some((f) => /floating\|"antenna"\|2 grew/.test(f)), `label_judge: ${JSON.stringify(mut.fails)}`);
  } finally { HOOKS.mutant = null; }
});

test('registry: the engine alone marks asset_critique read-only (no tool registry import)', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', "const { READ_ONLY } = await import('./src/activity.js'); await import('./src/engine.js'); console.log(READ_ONLY.has('asset_critique'))"], { cwd: path.join(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(out.trim(), 'true');
});

test('spec: an unknown class on the definition keeps its name and the reply names the thresholds used', () => {
  const e = engine();
  make(e, 'odd', [box('A', [0, 0, 0]), box('B', [16, 0, 0])]);
  // def.class arrives with P0.1 (art_model does not store it yet): set it on the stored definition
  e.models.get('odd').class = 'spaceship';
  const r = crit(e, 'odd', { checks: ['floating'] });
  assert.equal(r.class, 'spaceship');
  assert.match(r.thresholds, /^prop \(class "spaceship" is not a known class; known: fp_weapon, hero_prop, prop, character, vehicle_small, vehicle_large, structure, interior\)$/);
  assert.equal(crit(e, 'odd', { checks: ['floating'], class: 'ship' }).thresholds, 'vehicle_small');
});

// ---------- second review: fixes are verified before they are emitted ----------
// Each failure the reviewer reproduced (C:\dev-overflow\claude-tmp\p06-review2) has its own test here;
// the 32 reproduction models also run in the convergence corpus (REVIEW2).

const loop = async (e, name, rounds = 6) => {
  const call = async (op, a) => e.run(op, a);
  const states = new Set(), scores = [];
  let r;
  for (let k = 0; k <= rounds; k++) {
    r = crit(e, name);
    scores.push(r.score);
    const top = r.issues.find((x) => x.severity !== 'info');
    if (!top || top.fix_kind !== 'command') break;
    await runTool('art_model', top.apply.args, call);
    const h = JSON.stringify(e.models.get(name).parts);
    assert.ok(!states.has(h), `${name}: a state repeats (loop)`);
    states.add(h);
  }
  for (let k = 1; k < scores.length; k++) assert.ok(scores[k] >= scores[k - 1], `${name}: score ${scores.join(' -> ')}`);
  return r;
};

test('review 2 #1: a move is judged against every part (no oscillation between two neighbours, radial copies included)', async () => {
  const e = engine();
  // B between A and C: moving it out of one into the other is refused by the verification
  make(e, 'bridge', [box('A', [-12, 0, 0], { bevel: 1 }), box('C', [12, 0, 0], { bevel: 1 }), box('B', [0, 4, 0], { w: 12, h: 8, d: 8, bevel: 0.5 })]);
  const r0 = crit(e, 'bridge');
  for (const x of r0.issues.filter((y) => y.fix_kind === 'command')) assert.ok(x.verified.score_after >= r0.score, JSON.stringify(x));
  const end = await loop(e, 'bridge');
  assert.equal(end.verdict, 'pass');
  // radial arms (rotated copies about the centre) next to a box
  make(e, 'radial', [{ type: 'cylinder', name: 'H', r: 6, h: 16, segments: 24, color: '#888888' }, box('R', [12, 4, 0], { w: 12, h: 4, d: 4, bevel: 0.5, array: { count: 6, rotate: [0, 60, 0], about: [0, 0, 0] } }), box('X', [-20, 2, 0], { w: 8, h: 8, d: 8, bevel: 1 })]);
  assert.equal((await loop(e, 'radial')).verdict, 'pass');
});

test('review 2 #2: a joined shell left behind by a moved target is reported and moved; joined parts move with their target', () => {
  const e = engine();
  make(e, 'fc', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [12, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5 }), box('C', [21, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5, boolean: 'union', target: 'B' })]);
  const r = crit(e, 'fc');
  assert.notEqual(r.verdict, 'pass');
  const [f] = of(r, 'floating');
  assert.equal(f.part, 'C', 'the stranded shell is named by the part that made it');
  assert.ok(Object.keys(f.apply.args.set).includes('C'), JSON.stringify(f.apply));
  // a floating target with a joined part: both move together
  make(e, 'fc2', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [14, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5 }), box('C', [18, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5, boolean: 'union', target: 'B' })]);
  const [g] = of(crit(e, 'fc2'), 'floating');
  assert.deepEqual(Object.keys(g.apply.args.set).sort(), ['B', 'C']);
});

test('review 2 #3 + #4: a move lands on true face contact (no z-fighting left); faces of overlapping parts are not z-fighting', () => {
  const e = engine();
  // (a shallow graze: only a graze is moved, review 4 #6)
  make(e, 'o3', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [15.5, 0, 0], { bevel: 1 })]);
  const r = crit(e, 'o3');
  assert.equal(of(r, 'z_fighting').length, 0, 'the flush faces of an overlap are interpenetration, not z-fighting');
  assert.ok(r.metrics.z_fighting.overlapping_pairs >= 1 || r.metrics.z_fighting.pairs === 0);
  const [x] = of(r, 'interpenetration');
  assert.equal(x.measure.kind, 'graze');
  assert.equal(x.measure.clear_move, 0.5, 'clear_move is the true depth');
  assert.deepEqual(x.apply.args.set, { B: { at: [16, 0, 0] } });
  e.run('model_update', x.apply.args);
  const after = crit(e, 'o3');
  assert.equal(after.issues.filter((y) => y.severity !== 'info').length, 0, JSON.stringify(after.issues));
});

test('review 2 #5: a remesh (it writes another model) is advice, never a command; kit open shells are not scored', () => {
  const e = engine();
  make(e, 'tb', [box('A', [0, 0, 0], { bevel: 1, broken: true })]);
  const r = crit(e, 'tb', { checks: ['open_mesh'] });
  for (const x of of(r, 'open_mesh')) { assert.equal(x.fix_kind, 'advice'); assert.equal(x.apply, undefined); assert.match(x.fix, /art_model remesh, method cleanup, .*critique that one/); assert.doesNotMatch(x.fix, /art_model remesh \{/, 'in words, not a call'); }
  make(e, 'eng', [{ type: 'engine', name: 'E' }]);
  const g = crit(e, 'eng');
  assert.equal(of(g, 'open_mesh').length, 0);
  assert.match(of(g, 'kit_internal')[0].message, /open shells/);
});

test('review 2 #6: glass is never unioned into an opaque part (a move, or advice)', () => {
  const e = engine();
  make(e, 'gt', [box('A', [0, 0, 0], { bevel: 1 }), box('G', [0, 6, 0], { w: 48, h: 4, d: 4, glass: true, color: '#88ccff', bevel: 0.5 })]);
  const [x] = of(crit(e, 'gt'), 'interpenetration');
  assert.doesNotMatch(JSON.stringify(x.apply ?? {}), /union/);
  make(e, 'gi', [box('A', [0, 0, 0], { w: 32, h: 32, d: 32, bevel: 1 }), box('G', [0, 10, 0], { w: 8, h: 8, d: 8, glass: true, bevel: 0.5 })]);
  const [y] = of(crit(e, 'gi'), 'interpenetration');
  assert.equal(y.fix_kind, 'advice');
  assert.match(y.message, /see-through "G" is wholly inside opaque "A"/);
});

test('review 2 #7: no check ran -> not_scored (never pass / 100)', () => {
  const e = engine();
  make(e, 'one', [box('A', [0, 0, 0])]);
  for (const checks of [['interpenetration'], ['floating', 'z_fighting']]) {
    const r = crit(e, 'one', { checks });
    assert.deepEqual(r.checked, []);
    assert.equal(r.verdict, 'not_scored');
    assert.equal(r.score, null);
    assert.match(r.next, /No check ran/);
  }
});

test('review 2 #8: kit assemblies: their inside is one info line per type, not scored; kit_sharp_share kept', () => {
  const e = engine();
  for (const [n, p] of [['gear', { type: 'landing_gear', name: 'G', h: 24 }], ['turret', { type: 'turret', name: 'T' }], ['engine', { type: 'engine', name: 'E' }]]) {
    make(e, n, [p]);
    const r = crit(e, n);
    assert.equal(r.score, 100, `${n}: ${JSON.stringify(r.issues)}`);
    const k = of(r, 'kit_internal');
    assert.equal(k.length, 1);
    assert.equal(k[0].severity, 'info');
    assert.match(k[0].message, /kit-internal: .* not scored/);
    assert.equal(typeof r.metrics.sharp_edges.kit_sharp_share, 'number');
  }
  // an assembly against another part is still scored: a gear hanging 17 px under its deck floats
  make(e, 'gg', [box('Deck', [0, 18, 0], { w: 64, h: 8, d: 48, bevel: 1 }), { type: 'landing_gear', name: 'G', at: [16, 0, 0], h: 24, mirror: 'x' }]);
  const [f] = of(crit(e, 'gg'), 'floating');
  assert.ok(f && f.severity === 'error');
  assert.deepEqual(f.apply.args.set, { G: { at: [16, 17, 0] } }, 'the assembly moves (verified)');
});

test('review 2 #9: one time budget for the checks and the verification; next never suggests less than the default', () => {
  const e = engine();
  e.run('model_create', { name: 'g', template: 'gunship' });
  const t0 = performance.now();
  const r = crit(e, 'g', { budget_ms: 1500 });
  const ms = performance.now() - t0;
  assert.ok(ms < 1500 + 2500, `${Math.round(ms)} ms for budget 1500 (build + one bounded verification over)`);
  const b = crit(e, 'g', { budget_ms: 100 });
  assert.equal(b.verdict, 'incomplete');
  assert.doesNotMatch(b.next, /budget_ms:(\d{1,3})\b/, 'never a budget below the default');
  void r;
});

test('review 2 #10 + #11: a short verified move comes before a union; rig nodes are never unioned; on_hull parts move by lift', () => {
  const e = engine();
  // (5b: a rig part is one that articulates: the arm turns about a pivot of its own)
  make(e, 'rig', [box('body', [0, 0, 0], { bevel: 1 }), box('arm', [0, 6, 0], { w: 48, h: 4, d: 4, bevel: 0.5, parent: 'body', pivot: [0, 2, 0] })]);
  const [x] = of(crit(e, 'rig'), 'interpenetration');
  assert.doesNotMatch(JSON.stringify(x.apply ?? {}), /union/, 'a jointed part stays a part');
  // review 3: a part sunk half into its hull with lift:-4 is seated by design (an on_hull part cannot be
  // joined): info, kept; one lifted off its hull is moved back by its lift
  make(e, 'oh', [{ type: 'hull', name: 'H', length: 96, width: 32, height: 16, color: '#888888' }, box('P', [0, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5, on_hull: { hull: 'H', t: 0.5, u: 0, lift: -4 } })]);
  const [o] = of(crit(e, 'oh'), 'interpenetration');
  assert.equal(o.severity, 'info');
  assert.match(o.message, /placed on_hull by part "P"/);
  make(e, 'ohf', [{ type: 'hull', name: 'H', length: 96, width: 32, height: 16, color: '#888888' }, box('P', [0, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5, on_hull: { hull: 'H', t: 0.5, u: 0, lift: 3 } })]);
  const [f] = of(crit(e, 'ohf'), 'floating');
  assert.equal(f.fix_kind, 'command', f.fix);
  assert.ok(f.apply.args.set.P.on_hull && f.apply.args.set.P.on_hull.lift < 3, JSON.stringify(f.apply));
});

// ---------- third review (C:\dev-overflow\claude-tmp\p06-review3): H1, H2, M1, M5 and the lows ----------
// The reviewer's 57 models run in the convergence corpus (REVIEW3, with EXPECT); these pin the defects.

test('review 3 H1: merge:true is judged on the built geometry (a beam through a box is not a pass)', async () => {
  const e = engine();
  const { REVIEW3 } = await import('./fixtures/critique3d-corpus.js');
  const m = REVIEW3.merge_overlap;
  make(e, 'mo', m.parts, m.extra);
  const r = crit(e, 'mo');
  assert.notEqual(r.verdict, 'pass');
  const [x] = of(r, 'interpenetration');
  assert.ok(x && x.severity !== 'info', JSON.stringify(r.issues));
  assert.match(x.message, /merge:true only drops the faces where parts touch/);
  // the fix is a real union (no interior faces left), verified
  assert.equal(x.fix_kind, 'command');
  assert.deepEqual(Object.values(x.apply.args.set)[0], { boolean: 'union', target: 'A' });
  e.run('model_update', x.apply.args);
  assert.equal(crit(e, 'mo').verdict, 'pass');
});

test('review 3 H2: seated parts are not moved; moves keep the design and say what changes', async () => {
  const e = engine();
  const { REVIEW3, SUBMODELS3 } = await import('./fixtures/critique3d-corpus.js');
  for (const [n, p] of Object.entries(SUBMODELS3)) make(e, n, p);
  const setOf = (r) => r.issues.filter((x) => x.fix_kind === 'command').map((x) => x.apply.args.set);
  const moved = (r, part) => setOf(r).some((s) => s[part] && (s[part].at || s[part].transform));
  // rifle_basic: magazine and grip are seated in the receiver, the barrel in the handguard: never moved
  make(e, 'rb', REVIEW3.rifle_basic);
  const rb = crit(e, 'rb', { full: true });
  for (const p of ['magazine', 'grip', 'barrel', 'muzzle']) assert.ok(!moved(rb, p), `${p} is not moved: ${JSON.stringify(setOf(rb))}`);
  // (part: one part's issues, so alike ones are not grouped under another part)
  const pair = (n, p, q) => crit(e, n, { part: p, checks: ['interpenetration'] }).issues.find((y) => y.id === 'interpenetration' && y.parts.includes(p) && y.parts.includes(q));
  for (const p of ['magazine', 'grip']) {
    const x = pair('rb', p, 'receiver');
    assert.equal(x.measure.kind, 'seated', `${p}: ${x.message}`);
    assert.notEqual(x.severity, 'error');
  }
  // the magazine sinks along y: measure.axis says y (it used to say x, the thinnest side)
  assert.equal(pair('rb', 'magazine', 'receiver').measure.axis, 'y');
  // rifle_sockets: magazine and bolt only have a parent link (5b: grouping, not rigging): seated is a
  // normal hidden-overlap issue, fixed by a union or left, never by a move
  make(e, 'rs', REVIEW3.rifle_sockets);
  for (const p of ['magazine', 'bolt']) {
    const x = pair('rs', p, 'receiver');
    assert.equal(x.measure.kind, 'seated', x.message);
    assert.notEqual(x.severity, 'error', x.message);
    assert.ok(!x.apply || !Object.values(x.apply.args.set).some((s) => s.at || s.transform), JSON.stringify(x.apply));
  }
  // the same magazine on a socket stays a part: info "seated, kept separate", no command, no score
  make(e, 'rss', REVIEW3.rifle_sockets, { sockets: { well: { part: 'magazine', at: [0, 0, 6] } } });
  const xs = pair('rss', 'magazine', 'receiver');
  assert.equal(xs.severity, 'info', xs.message);
  assert.match(xs.message, /seated, kept separate/);
  assert.equal(xs.apply, undefined);
  // crate_handles: the band around the crate is joined, never moved under it; ship_arrays: ribs too
  make(e, 'ch', REVIEW3.crate_handles);
  assert.ok(!moved(crit(e, 'ch', { full: true }), 'band'));
  make(e, 'sa', REVIEW3.ship_arrays);
  assert.ok(!moved(crit(e, 'sa', { full: true }), 'rib'));
  // what changes, in words before the call: a 3 px clip is joined (a clip is never moved, review 4 #6)
  make(e, 'g3', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [13, 0, 0], { bevel: 1 })]);
  const [g] = of(crit(e, 'g3'), 'interpenetration');
  assert.match(g.fix, /^"B" clips into "A": join them: art_model update .*"B" stops being a separate part/);
  // a graze moves along its contact normal (a box sunk 0.5 px into a deck moves up, +y)
  make(e, 'gz', [box('deck', [0, 0, 0], { w: 48, h: 8, d: 48, bevel: 1 }), box('B', [0, 7.5, 0], { w: 8, h: 8, d: 8, bevel: 0.5 })]);
  const [z] = of(crit(e, 'gz'), 'interpenetration');
  assert.equal(z.measure.kind, 'graze');
  assert.deepEqual(z.measure.normal, [0, 1, 0]);
  assert.match(z.fix, /^move "B" 0\.5 px up \(\+y\) to at \[0,8,0\] to rest against "deck": /);
  // a part centred on x = 0 is never moved off it (the moves of a clip along x are refused for it)
  make(e, 'ctr', [box('A', [-14, 0, 0], { bevel: 1 }), box('M', [0, 4, 0], { w: 16, h: 8, d: 8, bevel: 0.5 })]);
  for (const s of setOf(crit(e, 'ctr', { full: true }))) if (s.M?.at) assert.equal(s.M.at[0], 0, JSON.stringify(s));
  // a thin panel through three of five arrayed ribs: no graze (sliding it off one rib puts it into
  // the next), and the ribs never move (their at moves all five copies)
  const sa = crit(e, 'sa', { checks: ['interpenetration'], full: true });
  const pr = sa.issues.find((x) => x.parts?.includes('panel') && x.parts?.includes('rib'));
  assert.ok(pr && pr.measure.kind !== 'graze', JSON.stringify(pr?.measure));
  // a magazine hung on the receiver through a pivot of its own, its top flush with the receiver's:
  // z_fighting reports it; the magazine is rig-bound (5b: its own pivot), the receiver is free: a
  // fix never touches the magazine (a flicker is a defect even at a joint)
  make(e, 'rsz', [box('receiver', [0, 0, 0], { w: 6, h: 8, d: 40, bevel: 0.5 }), box('magazine', [0, -6, 6], { w: 4, h: 14, d: 7, bevel: 0.5, parent: 'receiver', pivot: [0, 14, 0] })]);
  const zr = crit(e, 'rsz', { full: true });
  const zf = zr.issues.find((x) => x.id === 'z_fighting');
  assert.ok(zf, 'the flush top of the seated magazine is a z-fight');
  assert.ok(!zf.apply || !zf.apply.args.set.magazine, JSON.stringify(zf.apply));
  // both parts articulating (a socket on the receiver too): info, no penalty, no command
  make(e, 'rsj', [box('receiver', [0, 0, 0], { w: 6, h: 8, d: 40, bevel: 0.5 }), box('magazine', [0, -6, 6], { w: 4, h: 14, d: 7, bevel: 0.5, parent: 'receiver', pivot: [0, 14, 0] })], { sockets: { rail: { part: 'receiver', at: [0, 8, 0] } } });
  const zj = crit(e, 'rsj', { full: true });
  const zjf = zj.issues.find((x) => x.id === 'z_fighting');
  assert.equal(zjf.severity, 'info');
  assert.equal(zjf.apply, undefined);
  assert.match(zjf.message, /left as it is: every part in it is rig-bound \("receiver": a socket refers to it; "magazine": has a pivot of its own \(a joint\)\)/);
  assert.equal(zj.metrics.z_fighting.penalty, undefined, 'no penalty');
  // the same with a bare parent link (grouping, not rigging): judged exactly as with no parent at all
  // (a seated static pair: one union, which also removes the flush face)
  make(e, 'rsb', [box('receiver', [0, 0, 0], { w: 6, h: 8, d: 40, bevel: 0.5 }), box('magazine', [0, -6, 6], { w: 4, h: 14, d: 7, bevel: 0.5, parent: 'receiver' })]);
  make(e, 'rsn', [box('receiver', [0, 0, 0], { w: 6, h: 8, d: 40, bevel: 0.5 }), box('magazine', [0, -6, 6], { w: 4, h: 14, d: 7, bevel: 0.5 })]);
  const kinds = (n) => crit(e, n, { full: true }).issues.map((x) => [x.id, x.severity, x.fix_kind, x.measure?.kind]);
  assert.deepEqual(kinds('rsb'), kinds('rsn'));
  assert.ok(kinds('rsb').some(([, s]) => s !== 'info'));
  // a jointed child flush with its parent's bottom (a foot on a leg, ankle pivot): never the foot
  make(e, 'ft', [{ type: 'cylinder', name: 'leg', r: 2, h: 24, at: [0, 0, 0], segments: 12, color: '#333344' }, box('foot', [0, 0, 1.5], { w: 3.5, h: 2, d: 6, bevel: 0, parent: 'leg', pivot: [0, 2, -1.5] })]);
  const zl = crit(e, 'ft', { checks: ['z_fighting', 'interpenetration'], full: true }).issues.find((x) => x.id === 'z_fighting');
  assert.ok(zl);
  assert.ok(!zl.apply || !zl.apply.args.set.foot, JSON.stringify(zl.apply));
});

test('review 3 M1: an accepted fix never makes another issue grow (the reviewer\'s FAIL cases)', async () => {
  const e = engine();
  const { REVIEW3, SUBMODELS3 } = await import('./fixtures/critique3d-corpus.js');
  for (const [n, p] of Object.entries(SUBMODELS3)) make(e, n, p);
  const call = async (op, a) => e.run(op, a);
  const mag = (x) => x.measure?.[{ interpenetration: 'depth', floating: 'gap', z_fighting: 'area', sharp_edges: 'share', open_mesh: 'open_len' }[x.id]];
  const key = (x) => `${x.id}|${JSON.stringify(x.part ?? x.parts)}|${JSON.stringify(x.copy ?? x.copies ?? null)}`;
  for (const name of ['rifle_basic', 'overlap_chain', 'radial_spokes', 'car_simple', 'ship_hull_kit']) {
    const m = REVIEW3[name];
    make(e, name, m.parts ?? m, m.extra);
    let prev = null;
    for (let k = 0; k < 16; k++) {
      const r = crit(e, name, { full: true });
      if (prev) {
        const before = new Map(prev.issues.filter((x) => x.severity !== 'info').map((x) => [key(x), x]));
        for (const x of r.issues.filter((y) => y.severity !== 'info')) {
          const b = before.get(key(x));
          if (!b || typeof mag(x) !== 'number' || typeof mag(b) !== 'number') continue;
          assert.ok(mag(x) <= mag(b) * 1.05 + 0.05, `${name} round ${k}: ${key(x)} grew ${mag(b)} -> ${mag(x)}`);
        }
      }
      const top = r.issues.find((x) => x.fix_kind === 'command');
      if (!top) break;
      await runTool('art_model', top.apply.args, call);
      prev = r;
    }
  }
});

test('review 3 M5: advice never holds a refused call, and never suggests removing a visible part', async () => {
  const e = engine();
  const { REVIEW3, MODELS, REVIEW2, NEIGHBOURS, SUBMODELS, SUBMODELS3 } = await import('./fixtures/critique3d-corpus.js');
  for (const [n, p] of Object.entries({ ...SUBMODELS, ...SUBMODELS3 })) make(e, n, p);
  let advices = 0;
  for (const [name, m] of Object.entries({ ...MODELS, ...REVIEW2, ...NEIGHBOURS, ...REVIEW3 })) {
    make(e, name, m.parts ?? m, m.extra || {});
    for (const x of crit(e, name, { full: true }).issues.filter((y) => y.fix_kind === 'advice' && !y.unverified)) {
      advices++;
      assert.doesNotMatch(x.fix, /art_model update/, `${name} ${x.id}: ${x.fix}`);
      if (/\b(delete|remove)\b/i.test(x.fix)) assert.match(x.message, /cannot be seen/, `${name}: removal suggested for a visible part: ${x.fix}`);
    }
  }
  assert.ok(advices > 20, `${advices} advices checked`);
  // a trophy in a glass case shows through it: info, never "remove"
  make(e, 'tro', REVIEW3.glass_cabinet);
  const t = of(crit(e, 'tro', { full: true }), 'interpenetration').find((x) => x.parts.includes('trophy'));
  assert.equal(t.severity, 'info');
  assert.match(t.message, /shows through see-through "glass_box" as designed/);
  assert.doesNotMatch(t.fix, /remove|delete/);
});

test('review 3 lows: a thin plate gets a bevel under 14% of its thickness; the oracle sees z-fighting', async () => {
  const e = engine();
  const { bevelFor } = await import('../src/asset/critique/fixes.js');
  const ctx = { spec: { unit: 'px', bevel_width: 0.32 } };
  assert.equal(bevelFor(ctx, { bounds: { min: [0, 0, 0], max: [10, 0.1, 10] } }), 0.014, '0.1 px plate: 14% of it, not the 0.25 px step');
  assert.equal(bevelFor(ctx, { bounds: { min: [0, 0, 0], max: [16, 16, 16] } }), 1, 'a 16 px box keeps its 1 px bevel');
  make(e, 'thin', [box('base', [0, 0, 0], { w: 32, h: 4, d: 32, bevel: 0.5 }), box('plate', [0, 4, 0], { w: 10, h: 0.1, d: 10, bevel: 0 })]);
  const x = of(crit(e, 'thin'), 'sharp_edges').find((y) => y.part === 'plate');
  if (x && x.apply) assert.ok(x.apply.args.set.plate.bevel <= 0.014 + 1e-9, JSON.stringify(x.apply));
  // the oracle's z-fighting check: a flush plane fights, the same plane 1 px off does not
  const { oracle } = await import('./fixtures/critique3d-oracle.js');
  make(e, 'zf', [box('A', [0, 0, 0], { w: 32, h: 32, d: 8 }), { type: 'plane', name: 'PL', w: 16, h: 16, at: [0, 8, 4], color: '#ff0000' }]);
  assert.deepEqual(oracle(e.models.get('zf'), (n) => e.models.get(n)).zfight, [['A', 'PL']]);
  e.run('model_update', { name: 'zf', set: { PL: { at: [0, 8, 5] } } });
  assert.deepEqual(oracle(e.models.get('zf'), (n) => e.models.get(n)).zfight, []);
});

// ---------- review 4: paging, the rig rule, per-copy judging, intended floating, scores ----------

/** The reviewer's paging model (paging.mjs): n parts on a ground, every fourth floating, overlapping neighbours. */
const pagingParts = (n) => {
  const types = ['box', 'cylinder', 'cone', 'prism', 'wedge'];
  const parts = [{ type: 'box', name: 'ground', w: 400, h: 2, d: 400, at: [0, -2, 0], color: '#556644', bevel: 0.5 }];
  for (let i = 0; i < n; i++) {
    const t = types[i % types.length], x = (i % 10) * 30 - 150, z = Math.floor(i / 10) * 30 - 150, lift = [0, 0.5, 3, 7][i % 4];
    const p = { type: t, name: `p${i}`, at: [x, lift, z], color: '#888888' };
    if (t === 'box' || t === 'wedge') Object.assign(p, { w: 6 + (i % 3), h: 6, d: 6 }); else if (t === 'prism') Object.assign(p, { r: 3, h: 6, sides: 5 }); else Object.assign(p, { r: 3, h: 6, segments: 10 });
    parts.push(p);
    if (i % 3 === 0) parts.push({ type: 'box', name: `q${i}`, w: 4, h: 4, d: 4, at: [x + 3 + (i % 5) * 0.3, lift + 2, z], color: '#aa3333', rotate: [0, i * 7, 0] });
  }
  return parts;
};

test('review 4 #1: paging: following next literally ends, the pages are disjoint and together hold every issue once', async () => {
  const e = engine();
  const call = async (op, a) => e.run(op, a);
  const unit = (x) => `${x.id}|${x.severity}|${JSON.stringify(x.parts ?? x.part)}|${JSON.stringify(x.copies ?? x.copy ?? null)}`;
  for (const [n, extra] of [[60, {}], [60, { full: true }], [24, {}], [24, { checks: ['floating', 'sharp_edges'] }]]) {
    make(e, `pg${n}`, pagingParts(n), { overwrite: true });
    const seen = new Map(), members = new Map();
    let off = 0, pages = 0, total = null, bads = 0;
    for (;;) {
      const out = await runTool('art_asset', { action: 'critique', name: `pg${n}`, style: 'smooth', budget_ms: 120000, ...extra, ...(off ? { offset: off } : {}) }, call);
      const r = JSON.parse(out[0].text);
      pages++;
      if (total === null) total = Object.values(r.progress).reduce((s, p) => s + p.issues, 0);
      const lines = r.issues.filter((x) => x.id !== 'kit_internal');
      for (const x of lines) {
        seen.set(unit(x), (seen.get(unit(x)) || 0) + 1);
        for (const m of [JSON.stringify(x.parts ?? x.part), ...(x.similar?.parts || []).map((p) => JSON.stringify(p))]) members.set(`${x.id}|${m}`, (members.get(`${x.id}|${m}`) || 0) + 1);
        if (x.severity !== 'info') bads += 1 + (x.similar?.count || 0);
      }
      assert.ok(JSON.stringify(r).length <= (extra.full ? 24000 : 8000), 'the page fits its cap');
      const m = r.next.match(/offset:(\d+)/);
      if (!m) { assert.equal(r.more, undefined, 'no next page: nothing is left'); break; }
      assert.ok(lines.length > 0, 'a page is never empty while lines remain');
      assert.equal(Number(m[1]), off + lines.length, 'the next page starts right after this one');
      assert.ok(r.more && Object.values(r.more).reduce((s, v) => s + v, 0) > 0, 'more counts the lines after the page');
      off = Number(m[1]);
      assert.ok(pages < 60, 'paging ends');
    }
    assert.deepEqual([...seen].filter(([, v]) => v > 1), [], `${n} ${JSON.stringify(extra)}: a line on two pages`);
    assert.deepEqual([...members].filter(([, v]) => v > 1), [], `${n} ${JSON.stringify(extra)}: a part on two pages`);
    assert.equal(bads, total, `${n} ${JSON.stringify(extra)}: every error / warning shown exactly once (${pages} pages)`);
  }
});

test('review 4 rule: rig-bound parts are never moved, resized, retyped or joined; their issues alone are info', async () => {
  const e = engine();
  const b = (name, at, w, h, d, x = {}) => box(name, at, { w, h, d, bevel: 0.3, ...x });
  const clip = (p) => ({ clips: { open: { keys: [{ t: 0, parts: { [p]: { rot: [0, 0, 0] } } }, { t: 1, parts: { [p]: { rot: [0, -90, 0] } } }] } } });
  const cmds = (r) => r.issues.filter((x) => x.fix_kind === 'command').map((x) => x.apply.args.set);
  // z-fighting (zf2.mjs): a socketed magazine flush with the receiver: the static receiver is
  // resized, and the text names the faces that move
  make(e, 'mfs', [b('receiver', [0, 0, 0], 6, 8, 30), b('mag', [0, -6, 5], 6, 10, 6)], { sockets: { mag_well: { part: 'mag', at: [0, 0, 0] } } });
  const z1 = of(crit(e, 'mfs', { full: true }), 'z_fighting')[0];
  assert.equal(z1.fix_kind, 'command');
  assert.deepEqual(Object.keys(z1.apply.args.set), ['receiver'], 'the static partner changes, not the socketed magazine');
  assert.match(z1.fix, /^make "receiver" w 6 -> 5\.808 \(both x side faces move in 0\.096 px; the centre stays\)/);
  // a clip-animated door panel flush with its frame: the frame changes, never the panel
  make(e, 'df', [b('frame', [0, 0, 0], 24, 32, 3), b('panel', [0, 2, 0.5], 18, 26, 2)], clip('panel'));
  for (const s of cmds(crit(e, 'df', { full: true }))) assert.ok(!s.panel, JSON.stringify(s));
  // a top face flush with another top face: "the top face moves ...; the bottom stays"
  make(e, 'top', [b('slab', [0, 0, 0], 20, 4, 20), b('tile', [0, 2, 0], 6, 2, 6, { color: '#aa3333' })]);
  const z3 = of(crit(e, 'top', { full: true, checks: ['z_fighting'] }), 'z_fighting')[0];
  if (z3?.fix_kind === 'command' && /make/.test(z3.fix)) assert.match(z3.fix, /the top face moves (up|down) 0\.096 px; the bottom stays/);
  // floating (rigmove.mjs): an arm 0.2 px off its torso, hung on it through a shoulder pivot, is held
  // by its parent (info); a socketed magazine 0.6 px under the receiver is rig-bound alone: info, no
  // move. 5b: with a bare parent link (grouping, no pivot, no clip) the arm is static: a normal fix
  make(e, 'pa', [b('torso', [0, 20, 0], 8, 10, 4), b('arm', [-5.2, 20, 0], 2, 10, 2, { parent: 'torso', pivot: [0, 10, 0] })]);
  const fa = of(crit(e, 'pa'), 'floating')[0];
  assert.equal(fa.severity, 'info');
  assert.match(fa.message, /held by its parent "torso"/);
  make(e, 'pab', [b('torso', [0, 20, 0], 8, 10, 4), b('arm', [-5.2, 20, 0], 2, 10, 2, { parent: 'torso' })]);
  const fb = of(crit(e, 'pab'), 'floating')[0];
  assert.notEqual(fb.severity, 'info', fb.message);
  assert.equal(fb.fix_kind, 'command', fb.fix);
  assert.deepEqual(Object.keys(fb.apply.args.set), ['arm']);
  make(e, 'sm', [b('receiver', [0, 0, 0], 6, 8, 30), b('mag', [0, -10.6, 5], 4, 10, 6)], { sockets: { well: { part: 'mag', at: [0, 0, 0] } } });
  const fm = crit(e, 'sm');
  assert.equal(of(fm, 'floating')[0].severity, 'info');
  assert.match(of(fm, 'floating')[0].message, /every part in it is rig-bound \("mag": a socket refers to it\)/);
  assert.equal(fm.metrics.floating.penalty, undefined, 'no penalty');
  // interpenetration: a bolt (rig child) through a clip-animated charging handle: both rig-bound,
  // info; a static hinge in a frame is joined or left, never moved (only a graze moves)
  const { REVIEW4 } = await import('./fixtures/critique3d-corpus.js');
  make(e, 'smg', REVIEW4.smg.parts, REVIEW4.smg.extra);
  const bh = of(crit(e, 'smg', { full: true, checks: ['interpenetration'] }), 'interpenetration').find((x) => x.parts.includes('bolt') && x.parts.includes('charging_handle'));
  assert.equal(bh.severity, 'info', bh.message);
  // (the clip moves the handle against the bolt: a joint, though the bolt's parent link is bare)
  assert.match(bh.message, /form a joint \("charging_handle": a clip animates it\)/);
  // character: the torso carries the pivoted arms (rig-bound), so it is never moved; the pelvis /
  // torso graze is judged (5b: neither part articulates) and fixed, if at all, on the pelvis
  make(e, 'ch4', REVIEW4.character.parts, REVIEW4.character.extra);
  const c4 = crit(e, 'ch4', { full: true });
  for (const s of cmds(c4)) assert.ok(!(s.torso?.at || s.torso?.transform || s.torso?.boolean || s.arm_l || s.arm_r), JSON.stringify(s));
  make(e, 'dh', REVIEW4.door_hinges.parts, REVIEW4.door_hinges.extra);
  const dh = crit(e, 'dh', { full: true });
  for (const s of cmds(dh)) assert.ok(!(s.hinge?.at || s.panel), `no move of the hinge, nothing on the animated panel: ${JSON.stringify(s)}`);
  for (const x of of(dh, 'interpenetration').filter((y) => y.measure.kind === 'clip')) assert.doesNotMatch(String(x.fix), /^move /);
});

test('review 4 #9: a union of an arrayed part says how many copies merge and how many overlap', async () => {
  const e = engine();
  const { REVIEW4 } = await import('./fixtures/critique3d-corpus.js');
  make(e, 'fr', REVIEW4.fence_rock);
  const x = of(crit(e, 'fr', { full: true, checks: ['interpenetration'] }), 'interpenetration').find((y) => y.parts.includes('post') && y.parts.includes('rock'));
  assert.ok(x, 'the posts sunk into the rock');
  if (x.fix_kind === 'command') assert.match(x.fix, /all 6 copies of "post" are merged; 2 of them overlap/);
  else assert.doesNotMatch(x.fix, /art_model update/);
});

test('allow (review 6 M1): allows never pick the body, a finding belongs to the smaller group, a grounded skyline stands, allows are visible and bounded', async () => {
  const e = engine();
  const call = async (op, a) => e.run(op, a);
  const b = (name, w, h, d, at) => ({ type: 'box', name, w, h, d, at, color: '#888888', bevel: Math.min(w, h, d) * 0.1 });
  // (a box stands on its at: the deck, the seat on it, and a tower standing on the same floor 700 px away)
  const terrace = [b('deck', 140, 4, 100, [0, 0, 0]), b('seat', 18, 1, 4.5, [0, 4, 0]), b('tower', 80, 600, 80, [700, 0, 0])];
  // a prop: the tower is the largest group (volume), so the deck group is the smaller one and floats;
  // allowing the tower does not make the deck the body
  make(e, 'tv', terrace);
  const bad = (r) => of(r, 'floating').filter((x) => x.severity !== 'info');
  assert.ok(bad(crit(e, 'tv', { checks: ['floating'] })).some((x) => /deck/.test(x.message)));
  e.run('asset_allow', { name: 'tv', floating: ['tower'] });
  assert.ok(bad(crit(e, 'tv', { checks: ['floating'] })).some((x) => /deck/.test(x.message) && x.severity === 'error'), 'allowing the larger group never silences the smaller');
  // a structure: the deck and the tower both stand on the floor (the ground): nothing floats, no allow needed
  make(e, 'tvs', terrace);
  const rs = crit(e, 'tvs', { checks: ['floating'], class: 'structure' });
  assert.deepEqual(of(rs, 'floating').map((x) => x.message), []);
  assert.equal(rs.metrics.floating.grounded, 1);
  // the reviewer's hull + wing: allowing the hull leaves the wing's error and warns about the share
  const hull = box('hull', [0, 0, 0], { w: 64, h: 16, d: 32, bevel: 1.5 });
  const fl = (n, x) => box(n, [x, 30, 0], { w: 6, h: 6, d: 6, bevel: 0.5 });
  make(e, 'h', [hull, fl('wing', 0)]);
  e.run('asset_allow', { name: 'h', floating: ['hull'] });
  const rh = crit(e, 'h');
  assert.ok(of(rh, 'floating').some((x) => x.severity === 'error' && x.part === 'wing'), JSON.stringify(of(rh, 'floating').map((x) => x.message)));
  assert.ok(of(rh, 'floating').some((x) => x.severity === 'warning' && /1 of 2 parts .* allowed to float \(limit 25%\)/.test(x.message)));
  // visibility: every reply lists the allowed parts (in part order), metrics count the allowed findings,
  // a clean reply never says "Geometry is clean" while something is allowed
  const bits = Array.from({ length: 12 }, (_, i) => box(`bit${i}`, [-28 + i * 5, 40, 0], { w: 1, h: 1, d: 1, bevel: 0.1 }));
  const body = Array.from({ length: 40 }, (_, i) => box(`plate${i}`, [-30 + (i % 10) * 6, 0, Math.floor(i / 10) * 6 - 9], { w: 6, h: 2, d: 6, bevel: 0.5 }));
  make(e, 'v', [...body, ...bits.slice(0, 2)]);
  const al = JSON.parse((await runTool('art_asset', { action: 'allow', name: 'v', floating: ['bit1', 'bit0'] }, call))[0].text);
  assert.deepEqual(al.previous, { floating: null });
  assert.match(al.next, /The way back \(models keep no undo history\): art_asset \{action:"allow", name:"v", floating:null\}/);
  const rv = crit(e, 'v', { checks: ['floating'] });
  assert.equal(rv.verdict, 'pass', JSON.stringify(rv.issues.map((x) => x.message)));
  assert.deepEqual(rv.allowed, { floating: ['bit0', 'bit1'], findings: 2 });
  assert.equal(rv.metrics.floating.allowed, 2);
  assert.doesNotMatch(rv.next, /Geometry is clean/);
  assert.match(rv.next, /Score 100 \(2 allowed: bit0, bit1; art_asset allow floating:null takes them back\)/);
  const back = JSON.parse((await runTool('art_asset', { action: 'allow', name: 'v', floating: null }, call))[0].text);
  assert.deepEqual(back.previous, { floating: ['bit1', 'bit0'] });
  const rb = crit(e, 'v', { checks: ['floating'] });
  assert.equal(rb.allowed, undefined);
  assert.equal(of(rb, 'floating').filter((x) => x.severity === 'error').length, 2, 'the way back restores the findings');
  // with nothing allowed and nothing wrong the reply says clean
  make(e, 'v2', body);
  assert.match(crit(e, 'v2', { checks: ['floating'] }).next, /Geometry is clean/);
});

test('review 4 #8: floating on purpose: art_asset allow keeps it on the model; the critique shows it, no penalty; never a resize', async () => {
  const e = engine();
  const call = async (op, a) => e.run(op, a);
  // (14 px above its pedestal: wider than itself, so no nudge: the advice names the allow)
  make(e, 'orbm', [box('pedestal', [0, 0, 0], { w: 10, h: 6, d: 10, bevel: 0.5 }), box('orb', [0, 20, 0], { w: 4, h: 4, d: 4, bevel: 0.5 })]);
  const r0 = crit(e, 'orbm');
  const f0 = of(r0, 'floating')[0];
  assert.ok(f0 && f0.severity === 'error');
  assert.match(f0.fix, /if it floats on purpose, mark it allowed \(the art_asset action "allow" with floating \["orb"\]/);
  await assert.rejects(runTool('art_asset', { action: 'allow', name: 'orbm', floating: ['nope'] }, call), /allow: no part "nope" in "orbm" \(parts: pedestal, orb\)/);
  const a = JSON.parse((await runTool('art_asset', { action: 'allow', name: 'orbm', floating: ['orb'] }, call))[0].text);
  assert.deepEqual(a.allow, { floating: ['orb'] });
  assert.deepEqual(e.models.get('orbm').critique, { allow: { floating: ['orb'] } }, 'kept on the model');
  const r1 = crit(e, 'orbm');
  const f1 = of(r1, 'floating').find((x) => x.part === 'orb' && !/parts .* allowed to float/.test(x.message));
  assert.equal(f1.severity, 'info');
  assert.match(f1.message, /allowed by the author/);
  // (1 of 2 parts allowed: over the 25% share, a warning; the floating error itself is gone)
  assert.equal(r1.metrics.floating.penalty, 5);
  assert.match(of(r1, 'floating').find((x) => x.severity === 'warning').message, /1 of 2 parts/);
  assert.ok(r1.score > r0.score);
  // null clears it
  await runTool('art_asset', { action: 'allow', name: 'orbm', floating: null }, call);
  assert.equal(e.models.get('orbm').critique, undefined);
  assert.equal(of(crit(e, 'orbm'), 'floating')[0].severity, 'error');
  // a radial ring floating off its orb: the fix never changes the ring's radius (its at) or a size
  const { REVIEW4 } = await import('./fixtures/critique3d-corpus.js');
  make(e, 'fo', REVIEW4.floating_orb);
  for (const x of crit(e, 'fo', { full: true }).issues.filter((y) => y.id === 'floating' && y.fix_kind === 'command')) {
    for (const [k, p] of Object.entries(x.apply.args.set)) {
      assert.ok(!['w', 'h', 'd', 'r', 'scale', 'array'].some((f) => f in p), `a floating fix resizes ${k}: ${x.fix}`);
      if (k === 'rune') assert.fail(`the radial rune ring is moved (its radius would change): ${x.fix}`);
    }
  }
});

test('review 4 #10 + #11: the score is never 0; monotone except documented interactions; budget 8000; out of time says so', async () => {
  const { scoreOf, BUDGET_MS } = await import('../src/asset/critique/index.js');
  assert.equal(scoreOf(0), 100);
  assert.equal(scoreOf(1e9), 1, 'never 0 while something was built');
  assert.equal(BUDGET_MS, 8000);
  const e = engine();
  const s = (n) => crit(e, n).score;
  const core = box('core', [0, 0, 0], { w: 16, h: 16, d: 16, bevel: 1 });
  // documented exceptions (score6.mjs): an added part may change OTHER issues, so the score may rise.
  // (a) a bar joining two floating boxes to each other: one of the two floating issues goes away
  //     (they float as one group), the bar's two overlaps weigh less than the floating error it closed
  make(e, 'b0', [core, box('f1', [20, 4, 0], { w: 4, h: 4, d: 4, bevel: 0.3 }), box('f2', [28, 4, 0], { w: 4, h: 4, d: 4, bevel: 0.3 })]);
  make(e, 'b1', [core, box('f1', [20, 4, 0], { w: 4, h: 4, d: 4, bevel: 0.3 }), box('f2', [28, 4, 0], { w: 4, h: 4, d: 4, bevel: 0.3 }), box('bar', [24, 5, 0], { w: 10, h: 1, d: 1, bevel: 0.1 })]);
  assert.ok(s('b1') >= s('b0'), 'exception (a): the bar removes a floating issue');
  // (b) a bevelled shell around a sharp box hides the box's sharp edges (they are no longer exposed)
  make(e, 'h0', [box('A', [0, 0, 0], { bevel: 0 })]);
  make(e, 'h1', [box('A', [0, 0, 0], { bevel: 0 }), box('B', [0, -1, 0], { w: 18, h: 18, d: 18, bevel: 1.5 })]);
  assert.ok(s('h1') >= s('h0'), 'exception (b): the shell hides a sharp error behind a low hidden-overlap warning');
  // (c) a graze deepening into a seat: a seated pair is a low hidden-overlap warning (2), a graze a
  //     warning (5): sinking the part further is by design, the score rises
  make(e, 'g5', [core, box('top', [0, 15.5, 0], { w: 6, h: 6, d: 6, bevel: 0.5 })]);
  make(e, 'g20', [core, box('top', [0, 14, 0], { w: 6, h: 6, d: 6, bevel: 0.5 })]);
  assert.ok(s('g20') >= s('g5'), 'exception (c): seated weighs less than a graze');
  // the honest statement: adding a defect that changes no other issue never raises the score
  make(e, 'm0', [core, box('top', [0, 17, 0], { w: 6, h: 6, d: 6, bevel: 0.5 })]);
  make(e, 'm1', [core, box('top', [0, 17, 0], { w: 6, h: 6, d: 6, bevel: 0.5 }), box('far', [40, 0, 0], { w: 6, h: 6, d: 6, bevel: 0.5 })]);
  assert.ok(s('m1') < s('m0'), 'a second, separate floating part lowers the score');
  // many floating boxes: never 0
  make(e, 'many', Array.from({ length: 300 }, (_, i) => box(`b${i}`, [i * 10, (i % 2) * 3, 0], { w: 4, h: 4, d: 4, bevel: 0.5 })));
  const mr = crit(e, 'many', { checks: ['floating'], budget_ms: 60000 });
  assert.ok(mr.score >= 1, `score ${mr.score}`);
  // out of time: the issue stays, its fix says so in words (fix_kind unverified / not_examined)
  e.run('model_create', { name: 'g', template: 'gunship' });
  const g = crit(e, 'g', { budget_ms: 2500 });
  for (const x of g.issues.filter((y) => y.fix_kind === 'unverified' || y.fix_kind === 'not_examined')) {
    assert.doesNotMatch(x.fix, /art_model (update|remesh) \{/, 'in words only');
    assert.match(g.next, /budget_ms/);
  }
});

// ---------- round 5b: a bare parent link is grouping, not rigging ----------
test('round 5b: rig-bound means articulating; a static prop whose parts all have a parent is judged and fixed normally', async () => {
  const e = engine();
  const { REVIEW4 } = await import('./fixtures/critique3d-corpus.js');
  const cmds = (r) => r.issues.filter((x) => x.fix_kind === 'command').map((x) => x.apply.args.set);
  // static_cart: handle 0.4 px off the deck, crate sunk 0.4 px into it, both only parented: real issues, fixes
  make(e, 'cart', REVIEW4.static_cart);
  const c = crit(e, 'cart', { full: true });
  assert.ok(c.issues.some((x) => x.id === 'floating' && x.part === 'handle' && x.severity !== 'info'), JSON.stringify(c.issues.map((x) => [x.id, x.severity, x.message])));
  assert.ok(!c.issues.some((x) => /held by its parent|rig-bound|form a joint/.test(x.message)), 'nothing is excused by a bare parent link');
  assert.ok(cmds(c).length >= 1);
  // posed_rig: pivots, no clips yet: protected (nothing but looks on arm or head; the torso that
  // carries them is never moved)
  make(e, 'pr', REVIEW4.posed_rig);
  const p = crit(e, 'pr', { full: true });
  const looks = ['bevel', 'caps', 'color', 'material', 'texture', 'emissive', 'smooth'];
  for (const s of cmds(p)) for (const k of ['arm', 'head']) if (s[k]) assert.ok(Object.keys(s[k]).every((f) => looks.includes(f)), JSON.stringify(s));
  for (const s of cmds(p)) assert.ok(!(s.torso?.at || s.torso?.transform || s.torso?.boolean), JSON.stringify(s));
  const fa = p.issues.find((x) => x.id === 'floating' && x.part === 'arm');
  assert.ok(fa && fa.severity === 'info' && /held by its parent "torso"/.test(fa.message), JSON.stringify(fa));
  // a static parent carrying a pivoted child is not moved: the refusal says why
  make(e, 'sp', [box('base', [0, 0, 0], { w: 30, h: 4, d: 30, bevel: 0.5 }), box('body', [0, 3.5, 0], { w: 10, h: 10, d: 10, bevel: 0.5 }), box('lever', [0, 13.5, 0], { w: 2, h: 8, d: 2, bevel: 0.2, parent: 'body', pivot: [0, 0, 0] })]);
  const sp = crit(e, 'sp', { full: true });
  for (const s of cmds(sp)) assert.ok(!(s.body?.at || s.body?.transform), `body carries the pivoted lever: ${JSON.stringify(s)}`);
  const bx = sp.issues.find((x) => x.id === 'interpenetration' && x.parts.includes('body') && x.parts.includes('base'));
  if (bx && bx.fix_kind !== 'command') assert.match(bx.fix, /moves its child "lever" too, and that part is rig-bound|refused/);
  // a looks-only edit of a rig-bound part says position, size and pivot stay (decision B)
  make(e, 'lk', [box('receiver', [0, 0, 0], { w: 6, h: 8, d: 30, bevel: 0 }), box('mag', [0, -10, 5], { w: 4, h: 10, d: 6, bevel: 0 })], { sockets: { well: { part: 'mag', at: [0, 0, 0] } } });
  const lk = crit(e, 'lk', { full: true, checks: ['sharp_edges'] }).issues.find((x) => x.id === 'sharp_edges' && x.part === 'mag' && x.fix_kind === 'command');
  if (lk) assert.match(lk.fix, /looks only: its position, size and pivot do not change/);
});

// ---------- P0.1 alignment: units and twins ----------
test('P0.1 twins: five corpus models as pixel (32, 64, 512 px per metre) and smooth (texel_density 64, 512) give the same issues and equivalent fixes', async () => {
  const e = engine();
  const { REVIEW4 } = await import('./fixtures/critique3d-corpus.js');
  // (P1.1: a smooth model gets the smooth normal pass and a pixel one keeps its faceted normals, so the
  // shading differs by design; the smooth twins take normals:"flat" to shade like the pixel ones)
  const V = [['px32', { scale: 32 }, 1], ['px64', { scale: 64 }, 2], ['px512', { scale: 512 }, 16], ['sm64', { style: 'smooth', texel_density: 64, normals: 'flat' }, 1 / 32], ['sm512', { style: 'smooth', texel_density: 512, normals: 'flat' }, 1 / 32]];
  // numbers in metres, kinds as text
  const near = (x, y, w) => {
    if (typeof x === 'number') return assert.ok(typeof y === 'number' && Math.abs(x - y) <= 2e-3 * Math.max(1e-3, Math.abs(x)), `${w}: ${x} vs ${y}`);
    if (Array.isArray(x)) { assert.ok(Array.isArray(y) && y.length === x.length, `${w}: list ${JSON.stringify(x)} vs ${JSON.stringify(y)}`); return x.forEach((v, i) => near(v, y[i], `${w}[${i}]`)); }
    if (x && typeof x === 'object') { assert.deepEqual(Object.keys(y || {}).sort(), Object.keys(x).sort(), `${w}: keys`); for (const k of Object.keys(x)) near(x[k], y[k], `${w}.${k}`); return; }
    assert.equal(y, x, w);
  };
  for (const n of ['smg', 'zf_socket', 'fence_rock', 'static_cart', 'plane_wings']) {
    const m = REVIEW4[n], parts = Array.isArray(m) ? m : m.parts, extra = Array.isArray(m) ? {} : m.extra || {};
    const rows = {};
    for (const [lab, st, k] of V) {
      const name = `${n}_${lab}`, base = { name, parts, ...extra };
      e.run('model_create', { ...(k === 1 ? base : scaleLengths({ ...base }, k, { all: true })), ...st, name, unwrap: false, overwrite: true });
      const r = crit(e, name, { full: true });
      assert.equal(r.metrics.model.unit, st.style ? 'm' : 'px', `${name}: the reply names the model's unit`);
      const toM = st.style ? 1 : 1 / st.scale, stored = e.models.get(name).parts;
      rows[lab] = { score: r.score, verdict: r.verdict, issues: r.issues.map((x) => ({
        key: `${x.id}/${x.severity}/${x.fix_kind}/${JSON.stringify(x.part ?? x.parts)}`,
        mag: Object.fromEntries(Object.entries(x.measure || {}).filter(([kk, v]) => typeof v === 'number' && ['gap', 'depth', 'distance', 'open_len'].includes(kk)).map(([kk, v]) => [kk, v * toM])),
        set: x.apply ? setLengths(stored, x.apply.args.set, toM) : null,
      })).sort((a, b) => a.key.localeCompare(b.key)) };
      // a smooth fix call is in metres and passes P0.1's size checks when applied
      if (st.style) for (const x of r.issues.filter((y) => y.fix_kind === 'command')) {
        e.run('model_create', { ...structuredClone(e.models.get(name)), name: `${name}_v`, overwrite: true, unwrap: false });
        const u = e.run('model_update', { ...x.apply.args, name: `${name}_v` });
        assert.ok(!JSON.stringify(u).match(/implausible|px typed as metres|divide them by 32/), `${name}: ${x.fix.slice(0, 100)} -> ${JSON.stringify(u.warnings ?? u.notes ?? '')}`);
      }
    }
    for (const lab of ['px64', 'px512', 'sm64', 'sm512']) near(rows.px32, rows[lab], `${n} px32 vs ${lab}`);
  }
});

// M3 (review 6): every number of a critique reply is either converted to the model's unit (POW: lengths,
// areas, volumes) or listed here as unitless. A new length that is not classified fails, and on a
// pixel / smooth twin each classified metric is the pixel one / 32^power.
const UNITLESS = new Set([
  'score', 'partial_score', 'score_after', 'issues_after', 'issues', 'count', 'n', 'ms', 'build_ms', 'penalty', 'triangles', 'parts', 'shells', 'groups', 'pairs', 'pairs_tested',
  'share', 'limit', 'crease_angle', 'hard_edges', 'sharp_edges', 'sharp_parts', 'candidate_pairs', 'tested', 'grid', 'overlapping', 'overlapping_pairs', 'graze', 'clip', 'seated', 'seated_kept',
  'copies_compared', 'tried', 'verified', 'instances', 'types', 'copy', 'copies', 'offset', 'normal', 'direction', 'of_smaller', 'group_parts', 'edges', 'of_model_sharp',
  'open_edges', 'non_manifold', 'flipped', 'checked', 'closed', 'open', 'allowed', 'allowed_parts', 'of_parts', 'share_parts', 'share_triangles', 'grounded', 'findings', 'repeated',
]);
/** progress.<check>.amount is converted by the check's magnitude (gap / depth / length: power 1, z_fighting area: 2). */
const CONVERTED_PATHS = /^progress\.[a-z_]+\.amount$/;
function numericLeaves(v, at = [], out = []) {
  if (typeof v === 'number') out.push({ path: at.join('.'), key: [...at].reverse().find((k) => !/^\d+$/.test(k)) });
  else if (Array.isArray(v)) v.forEach((x, i) => numericLeaves(x, [...at, String(i)], out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) numericLeaves(x, [...at, k], out);
  return out;
}
const UNIT_PARTS = (m) => [
  { type: 'box', name: 'deck', w: 20 * m, h: 2 * m, d: 12 * m, at: [0, 4 * m, 0], color: '#777777' },
  { type: 'box', name: 'handle', w: 1 * m, h: 8 * m, d: 1 * m, at: [-10.9 * m, 6 * m, 0], color: '#777777' },
  { type: 'box', name: 'crate', w: 8 * m, h: 6 * m, d: 8 * m, at: [0, 5.6 * m, 0], color: '#777777' },
  { type: 'box', name: 'plate', w: 6 * m, h: 0.5 * m, d: 6 * m, at: [6 * m, 6 * m, 3 * m], color: '#777777' },
  { type: 'box', name: 'plate2', w: 4 * m, h: 0.5 * m, d: 4 * m, at: [6 * m, 6 * m, 3 * m], color: '#777777' },
  { type: 'revolve', name: 'band', profile: [[3 * m, 0], [3 * m, 2 * m]], segments: 16, at: [-5 * m, 6 * m, -3 * m], color: '#777777' },
];
test('units: every number of a critique reply is classified (length / area / volume converted, or unitless); pixel and smooth twins agree', () => {
  const replies = {};
  for (const [lab, smooth] of [['pixel', false], ['smooth', true]]) {
    const e = engine();
    make(e, 'u', UNIT_PARTS(smooth ? 1 / 32 : 1), smooth ? { style: 'smooth' } : {});
    replies[lab] = crit(e, 'u', { full: true, budget_ms: 30000 });
  }
  const bad = [];
  for (const [lab, r] of Object.entries(replies)) {
    // (the fix calls are covered by the twin tests through setLengths)
    for (const leaf of numericLeaves({ ...r, issues: r.issues.map(({ apply: _a, ...x }) => x) })) if (!(leaf.key in POW) && !UNITLESS.has(leaf.key) && !CONVERTED_PATHS.test(leaf.path)) bad.push(`${lab}: ${leaf.path}`);
  }
  assert.deepEqual([...new Set(bad)], [], 'classify these reply numbers: POW (src/asset/critique/index.js) for lengths / areas / volumes, else UNITLESS here');
  // the metrics of both twins: each converted number is the pixel one / 32^power, unitless ones equal
  const get = (o, p) => p.split('.').reduce((v, k) => v?.[k], o);
  const px = new Set(numericLeaves(replies.pixel.metrics).map((l) => l.path));
  let compared = 0;
  const off = [];
  for (const l of numericLeaves(replies.smooth.metrics)) {
    if (!px.has(l.path) || /(^|\.)(ms|build_ms|penalty)$|^verify\./.test(l.path)) continue;
    const want = get(replies.pixel.metrics, l.path) / 32 ** (POW[l.key] ?? 0), got = get(replies.smooth.metrics, l.path);
    if (Math.abs(got - want) > 2e-3 * Math.abs(want) + 1e-9) off.push(`metrics.${l.path}: smooth ${got} vs pixel / 32^${POW[l.key] ?? 0} = ${want}`);
    compared++;
  }
  assert.deepEqual(off, []);
  assert.ok(compared > 20, `${compared} metrics compared`);
});

// review 6 M2 + L1: a part riding rigidly on an animated parent (no pivot or clip channel of its own)
// keeps its gap forever: it floats relative to that parent, with a verified move; only parts that
// articulate themselves get the joint tolerance. Clip targets are parsed, not searched ("keys").
test('rig (review 6 M2, L1): a rider off its animated parent floats with a verified move; a joint of its own keeps the tolerance; clip channels match exactly', () => {
  const e = engine();
  const clip = (p) => ({ clips: { open: { keys: [{ t: 0, parts: { [p]: { rot: [0, 0, 0] } } }, { t: 1, parts: { [p]: { rot: [0, -90, 0] } } }] } } });
  const frame = box('frame', [0, 0, 0], { w: 40, h: 64, d: 4 });
  const door = box('door', [0, 2, 3], { w: 30, h: 50, d: 2, bevel: 0.3 });
  const handle = (z, x = {}) => box('handle', [10, 2, z], { w: 2, h: 8, d: 2, bevel: 0.3, parent: 'door', ...x });
  for (const [n, z] of [['A', 4 + 2 + 1], ['A2', 4 + 20 + 1]]) {
    make(e, n, [frame, door, handle(z)], clip('door'));
    const x = of(crit(e, n), 'floating').find((y) => y.part === 'handle');
    assert.equal(x.severity, 'error', `${n}: ${x.message}`);
    assert.match(x.message, /rides on its moving parent "door" without a pivot of its own: the gap never closes/);
    assert.equal(x.fix_kind, 'command', `${n}: ${x.fix}`);
    assert.match(x.fix, /to touch "door"/);
    assert.ok(x.verified.issues_after < 99);
    e.run('model_update', { name: n, set: x.apply.args.set });
    assert.equal(of(crit(e, n), 'floating').filter((y) => y.severity !== 'info').length, 0, `${n}: the move closes it`);
  }
  // a handle with a pivot of its own articulates: the small gap is its joint (info)
  make(e, 'C', [frame, door, handle(4 + 0.5 + 1, { pivot: [10, 2, 4] })], clip('door'));
  assert.equal(of(crit(e, 'C'), 'floating').find((y) => y.part === 'handle').severity, 'info');
  // a part named "keys" is not a clip target (the clip has "keys" in its structure, not as a channel)
  const res = {};
  for (const n of ['keys', 'keyz']) {
    make(e, `E_${n}`, [frame, door, box(n, [0, 50, 10], { w: 4, h: 4, d: 4, bevel: 0.3 })], clip('door'));
    const x = of(crit(e, `E_${n}`), 'floating').find((y) => y.part === n);
    res[n] = [x.severity, x.fix_kind, x.message.replace(n, 'P')];
  }
  assert.deepEqual(res.keys, res.keyz);
  assert.equal(res.keys[0], 'error');
});

// review 6 L2: natural placements pass: a see-through surface flush on its support and a decal flush
// on its face are overlays, not z-fighting; a part seated a few centimetres into its support is seated
test('natural placements (review 6 L2): flush water / glass and decals are overlays; a canopy seated a few cm is seated, not a graze', () => {
  const e = engine();
  const st = { style: 'smooth', class: 'vehicle_small' };
  const hull = { type: 'box', name: 'hull', w: 1, h: 0.8, d: 7, at: [0, 0.4, 0], bevel: 'auto', color: '#667788' };
  const canopy = (y) => ({ type: 'box', name: 'canopy', w: 0.6, h: 0.4, d: 1.4, at: [0, y, -1.2], bevel: 'auto', opacity: 0.6, color: '#7fd6ff' });
  const res = {};
  // (a box stands on its at: the hull top is at 1.2)
  for (const [lab, y] of [['flush', 1.2], ['seated 2 cm', 1.18], ['seated 5 cm', 1.15], ['deep 30 cm', 0.9]]) {
    make(e, 'f', [hull, canopy(y)], { ...st, overwrite: true });
    const r = crit(e, 'f');
    res[lab] = r.issues.filter((x) => x.severity !== 'info').map((x) => `${x.id}:${x.severity}`);
  }
  assert.deepEqual(res.flush, [], 'flush glass on the hull is an overlay');
  assert.deepEqual(res['seated 2 cm'], []);
  assert.deepEqual(res['seated 5 cm'], [], 'within the vehicle seat depth (6 cm): seated, not grazing');
  assert.ok(res['deep 30 cm'].length > 0, 'a canopy sunk 30 cm is still reported');
  // two opaque parts back to back are hidden contact; two see-through parts flush still fight
  make(e, 'g', [{ ...hull, opacity: 0.5 }, { ...canopy(1.2) }], { ...st, overwrite: true });
  assert.ok(of(crit(e, 'g'), 'z_fighting').some((x) => x.severity !== 'info'), 'glass on glass still fights');
  // a decal flush on a face (same facing) is an overlay
  make(e, 'd', [hull, { type: 'decal', name: 'mark', kind: 'arrow', at: [0, 0.8, 3.5], color: '#ffffff' }], { ...st, overwrite: true });
  assert.equal(of(crit(e, 'd'), 'z_fighting').filter((x) => x.severity !== 'info').length, 0);
});

// review 6 L3: findings of one kind from one generator or one parent taper (full, then half the one
// before): a group costs under twice its heaviest finding. Different parts each cost in full.
test('repetition (review 6 L3): alike findings of one generator / parent taper; different parts still cost in full', () => {
  const e = engine();
  const deck = box('deck', [0, 0, 0], { w: 120, h: 4, d: 40, bevel: 0.4 });
  // 20 copies of one arrayed stud, each floating 3 px above the deck
  make(e, 'arr', [deck, box('stud', [-50, 7, 0], { w: 2, h: 2, d: 2, bevel: 0.2, array: { count: 20, step: [5, 0, 0] } })]);
  const ra = crit(e, 'arr', { checks: ['floating'] });
  assert.equal(ra.metrics.floating.repeated, 19);
  assert.ok(ra.metrics.floating.penalty <= 2 * 15, `one generator: ${ra.metrics.floating.penalty}`);
  assert.equal(ra.verdict, 'fail', 'the defect still costs');
  // 20 separate parts floating the same way: each its own finding at full weight
  make(e, 'sep', [deck, ...Array.from({ length: 20 }, (_, i) => box(`s${i}`, [-50 + i * 5, 7, 0], { w: 2, h: 2, d: 2, bevel: 0.2 }))]);
  const rs = crit(e, 'sep', { checks: ['floating'] });
  assert.equal(rs.metrics.floating.repeated, undefined);
  assert.equal(rs.metrics.floating.penalty, 20 * 15);
  assert.ok(rs.score < ra.score);
  // children of one parent group too
  make(e, 'kids', [deck, box('rack', [0, 30, 0], { w: 4, h: 4, d: 4, bevel: 0.4 }), ...Array.from({ length: 6 }, (_, i) => box(`k${i}`, [-50 + i * 5, 7, 0], { w: 2, h: 2, d: 2, bevel: 0.2, parent: 'rack' }))]);
  const rk = crit(e, 'kids', { checks: ['floating'] });
  assert.ok(rk.metrics.floating.repeated >= 5, JSON.stringify(rk.metrics.floating));
});

// P1.1 / P1.2 in the critique: bevel:"auto" and bevel strips are softened; a shading-only soft edge
// (a high crease) is softened for shading, but a corner sharper than BEVEL_TURN keeps a hard silhouette
test('P1.1 / P1.2: bevel:"auto" is not sharp; a shading-only soft corner still shows on the silhouette', () => {
  const e = engine();
  const B = (x) => ({ type: 'box', name: 'a', w: 0.5, h: 0.4, d: 0.3, color: '#888888', ...x });
  const sharpOf = (parts, x = {}) => { make(e, 'p', parts, { style: 'smooth', class: 'prop', overwrite: true, ...x }); return crit(e, 'p', { checks: ['sharp_edges'] }).metrics.sharp_edges; };
  assert.equal(sharpOf([B({ bevel: 'auto' })]).sharp_len, 0);
  assert.equal(sharpOf([B({ bevel: 'auto', hard: true })]).sharp_len, 0, 'hard: its strips are still a bevel');
  assert.equal(sharpOf([{ type: 'cylinder', name: 'a', r: 0.2, h: 0.5, segments: 24, bevel: 'auto', color: '#888888' }]).sharp_len, 0);
  const soft = sharpOf([B({})], { crease: 180 });
  assert.ok(soft.sharp_len > 0 && soft.silhouette_len === soft.sharp_len, JSON.stringify(soft));
  assert.equal(sharpOf([B({})]).silhouette_len, undefined);
});

// E1 / Q1 after the merge: a scene document is not critiqued (one line, points to check, no build);
// a mirrored named assembly (Q1: "eng" + "eng_r") gives no false floating and no duplicate finding
test('E1 scenes and Q1 mirrored assemblies: a scene gets the place critique (E8) in under 5 s; eng / eng_r are judged once', () => {
  const e = engine();
  const S = { style: 'smooth', unwrap: false, overwrite: true };
  e.run('model_create', { name: 'deck', ...S, class: 'structure', parts: [{ type: 'box', w: 200, h: 0.5, d: 200, color: '#dddddd' }] });
  e.run('model_create', { name: 'flower', ...S, parts: [{ type: 'cylinder', r: 0.05, h: 0.3, segments: 5, color: '#ff66aa' }] });
  e.run('model_create', { name: 'big', ...S, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'scatter', model: 'flower', on: 'deck', count: 3000, min_distance: 0.2, seed: 3 }] });
  // (E8: before, a scene was out of scope here; now it gets the place critique, and the model checks are refused)
  assert.throws(() => crit(e, 'big'), /a scene takes name, offset and plan/);
  const t0 = performance.now();
  const r = e.run('asset_critique', { name: 'big' });
  assert.ok(performance.now() - t0 < 5000, 'a place of 3,000 instances in under 5 s');
  assert.equal(r.kind, 'place');
  assert.ok(r.score >= 1 && r.score <= 100 && typeof r.next === 'string');
  const ship = (x) => ({ name: 'ship', ...S, class: 'vehicle_small', parts: [{ type: 'box', name: 'hull', w: 2, h: 1, d: 6, bevel: 'auto', color: '#667788' }, { type: 'engine', name: 'eng', at: [x, 0.5, 1], r: 0.3, len: 1.5, mirror: 'x' }] });
  e.run('model_create', ship(1.3));
  const rs = crit(e, 'ship', { full: true });
  assert.deepEqual(rs.issues.filter((x) => x.severity !== 'info').map((x) => x.message), [], 'both engines touch the hull: nothing floats');
  e.run('model_create', ship(1.4));
  const fl = of(crit(e, 'ship', { full: true }), 'floating').filter((x) => x.severity !== 'info');
  assert.equal(fl.length, 1, `one finding for the mirrored pair: ${JSON.stringify(fl.map((x) => x.message))}`);
  assert.match(fl[0].fix, /\(all 2 copies\)/);
});
