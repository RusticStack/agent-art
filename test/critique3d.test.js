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
import { CHAR_CAP } from '../src/asset/critique/index.js';
import { critiqueSpec } from '../src/asset/critique/spec.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-crit3d-')) });
const box = (name, at, extra = {}) => ({ type: 'box', name, w: 16, h: 16, d: 16, at, color: '#888888', ...extra });
const make = (e, name, parts, extra = {}) => e.run('model_create', { name, parts, unwrap: false, ...extra });
const crit = (e, name, a = {}) => e.run('asset_critique', { name, style: 'smooth', ...a });
const of = (r, id) => r.issues.filter((x) => x.id === id);
const near = (v, want, tol, what) => assert.ok(Math.abs(v - want) <= tol, `${what}: ${v} vs ${want} +- ${tol}`);
const hasFix = (x) => {
  assert.ok(typeof x.fix === 'string' && x.fix.length > 10, `${x.id} has a fix`);
  assert.ok(x.fix_kind === 'command' || x.fix_kind === 'advice', `${x.id} fix_kind`);
  if (x.fix_kind === 'command') assert.ok(x.apply && x.apply.tool && x.apply.args, `${x.id}: a command fix has apply`);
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
  assert.match(x.fix, /^art_model update \{name:"raw", set:\{"A":\{bevel:\d/);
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

test('interpenetration: boxes overlapping 4 px fail, touching boxes pass; cutters and merge are not flagged', () => {
  const e = engine();
  make(e, 'ov', [box('A', [0, 0, 0]), box('B', [12, 0, 0])]);
  const r = crit(e, 'ov', { checks: ['interpenetration'] });
  const [x] = of(r, 'interpenetration');
  assert.ok(x, 'overlap reported');
  assert.deepEqual([...x.parts].sort(), ['A', 'B']);
  near(x.measure.depth, 4, 0.3, 'depth');
  assert.equal(x.measure.axis, 'x');
  near(x.measure.volume, 4 * 16 * 16, 80, 'volume');
  hasFix(x);
  // a short move to true face contact (the snap), verified before it is shown
  assert.equal(x.fix_kind, 'command');
  assert.deepEqual(x.apply.args.set, { B: { at: [16, 0, 0] } });
  assert.deepEqual(x.verified, { score_after: 100 - 35, issues_after: 2 }, 'only the two boxes\' sharp edges are left');
  e.run('model_update', x.apply.args);
  const moved = crit(e, 'ov', { checks: ['interpenetration', 'floating'] });
  assert.equal(moved.issues.length, 0, `move fix: ${JSON.stringify(moved.issues)}`);
  make(e, 'ov2', [box('A', [0, 0, 0]), box('B', [12, 0, 0], { boolean: 'union', target: 'A' })]);
  assert.equal(of(crit(e, 'ov2', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'union fix');
  make(e, 'touch', [box('A', [0, 0, 0]), box('B', [16, 0, 0])]);
  assert.equal(of(crit(e, 'touch', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'touching is fine');
  make(e, 'sink', [box('A', [0, 0, 0]), box('B', [15.8, 0, 0])]);
  assert.equal(of(crit(e, 'sink', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'a 0.2 px designed sink is below the tolerance');
  make(e, 'cut', [box('A', [0, 0, 0]), box('C', [8, 4, 0], { w: 8, h: 8, d: 20, boolean: 'subtract' })]);
  assert.equal(of(crit(e, 'cut', { checks: ['interpenetration'] }), 'interpenetration').length, 0, 'a consumed cutter is not a part');
  make(e, 'merged', [box('A', [0, 0, 0]), box('B', [12, 0, 0])], { merge: true });
  const m = crit(e, 'merged', { checks: ['interpenetration'] });
  assert.equal(m.skipped[0].id, 'interpenetration');
  assert.match(m.skipped[0].why, /merge/);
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
  assert.match(x.fix, /"H" \{"caps":true\}: sharp_edges of H would appear/);
  make(e, 'closed', [hull()]);
  const p = crit(e, 'closed', { checks: ['open_mesh'] });
  assert.equal(of(p, 'open_mesh').length, 0, JSON.stringify(p.issues));
  assert.equal(p.metrics.open_mesh.closed, 1);
  // a tube standing on a box: capping it is verified (one rim rests on the box, the other is a small
  // share of the hard edges)
  make(e, 'tube', [box('A', [0, 0, 0], { bevel: 1 }), { type: 'tube', name: 'T', from: [0, 16, 0], to: [0, 30, 0], r: 3, caps: false, color: '#888888' }]);
  const t = of(crit(e, 'tube', { checks: ['open_mesh'] }), 'open_mesh')[0];
  assert.equal(t.fix_kind, 'command', t.fix);
  assert.deepEqual(t.apply.args.set, { T: { caps: true } });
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

test('gunship: every check runs in a few seconds with a capped, sane report', () => {
  const e = engine();
  e.run('model_create', { name: 'g', template: 'gunship' });
  for (const style of ['pixel', 'smooth']) {
    const t0 = performance.now();
    const r = e.run('asset_critique', { name: 'g', style });
    const ms = performance.now() - t0;
    assert.ok(ms < 15000, `${style}: ${Math.round(ms)} ms`);
    assert.deepEqual(r.checked, CHECK_IDS, `${style}: all checks ran (skipped ${JSON.stringify(r.skipped)})`);
    assert.equal(r.class, 'ship');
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
    for (const x of r.issues) for (const l of [].concat(x.part ?? x.parts)) {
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
  if (b.metrics.interpenetration.truncated) {
    assert.equal(b.verdict, 'incomplete');
    assert.equal(b.score, null);
    assert.equal(typeof b.partial_score, 'number');
    assert.match(b.next, /interpenetration \(stopped at budget_ms 100\).*budget_ms:400/);
  }
});

test('art_asset tool: registered, typed, helpful errors, help topic', async () => {
  const t = TOOLS.find((x) => x.name === 'art_asset');
  assert.ok(t);
  assert.deepEqual(t.inputSchema.properties.action.enum, ['critique']);
  assert.ok(READ_ONLY.has('asset_critique'));
  const e = engine();
  const call = async (op, a) => e.run(op, a);
  make(e, 'ov', [box('A', [0, 0, 0]), box('B', [12, 0, 0])]);
  const out = await runTool('art_asset', { action: 'critique', name: 'ov', checks: ['floating'] }, call);
  assert.equal(JSON.parse(out[0].text).model, 'ov');
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', checks: ['nope'] }, call), /unknown check "nope" \(checks: sharp_edges, interpenetration, floating, z_fighting, open_mesh\)/);
  await assert.rejects(runTool('art_asset', { action: 'polish', name: 'ov' }, call), /unknown action "polish" \(actions: critique\)/);
  await assert.rejects(runTool('art_asset', { action: 'reference', name: 'ov' }, call), /"reference" is planned/);
  await assert.rejects(runTool('art_asset', { name: 'ov' }, call), /action is required \(actions: critique\)/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', parts: [] }, call), /unknown argument "parts" \(critique takes: name, checks, full, style, class, max_triangles, budget_ms\)/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', class: 'spaceship' }, call), /unknown class "spaceship" \(classes: weapon, .*prop.*ship/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', style: 'hd' }, call), /style must be "pixel"\|"smooth"/);
  await assert.rejects(runTool('art_asset', { action: 'critique' }, call), /critique needs name/);
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'nope' }, call), /No model "nope"/);
  const help = helpText({ topic: 'asset' });
  for (const id of CHECK_IDS) assert.match(help, new RegExp(`- ${id}: `), `help documents ${id}`);
  assert.match(help, /SCORE: 100 - sum over checks/);
});

test('spec: thresholds follow class and style (pixel px, 32 px = 1 m)', () => {
  const a = critiqueSpec({ name: 'x' });
  assert.equal(a.style, 'pixel'); assert.equal(a.class, 'prop'); assert.equal(a.unit, 'px');
  assert.equal(critiqueSpec({ template: 'gunship' }).class, 'ship');
  assert.equal(critiqueSpec({ weapon: true }).class, 'weapon');
  assert.equal(critiqueSpec({ class: 'fighter' }).group, 'ship');
  assert.equal(critiqueSpec({ style: 'smooth' }).unit, 'm', 'smooth geometry is in metres');
  assert.equal(critiqueSpec({}, { style: 'smooth' }).unit, 'px', 'judging a pixel model as smooth keeps px');
  assert.ok(critiqueSpec({ class: 'ship' }).interpen > critiqueSpec({ class: 'weapon' }).interpen);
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
  // the same in glass: never a union (it would strip the walls): advice
  make(e, 'gl', [box('A', [0, 0, 0], { w: 32, h: 32, d: 32 }), box('B', [8, 8, 0], { w: 8, h: 8, d: 8, glass: true })]);
  const [g] = of(crit(e, 'gl', { checks: ['interpenetration'] }), 'interpenetration');
  assert.equal(g.fix_kind, 'advice');
  assert.match(g.fix, /no union: "B" is see-through/);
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

test('convergence: every command is verified, the score never drops, no loop; a pass is clean by an independent oracle', async (t) => {
  const { MODELS, REVIEW2, NEIGHBOURS, SUBMODELS } = await import('./fixtures/critique3d-corpus.js');
  const { oracle } = await import('./fixtures/critique3d-oracle.js');
  const { PART_DOCS, PART_COMMON } = await import('../src/model3d.js');
  const { ASSEMBLIES } = await import('../src/kitparts.js');
  const e = engine();
  const call = async (op, a) => e.run(op, a);
  for (const [n, p] of Object.entries(SUBMODELS)) make(e, n, p);
  const corpus = { ...MODELS, ...REVIEW2, ...NEIGHBOURS };
  assert.ok(Object.keys(corpus).length >= 54, `corpus ${Object.keys(corpus).length} models`);
  // relaxed JSON (bare keys) of the first art_model call in a fix text
  const firstCall = (text) => {
    const m = text.match(/art_model (update) (\{.*)$/);
    assert.ok(m, `fix text names an art_model call: ${text}`);
    let depth = 0, end = 0;
    for (let i = 0; i < m[2].length; i++) { if (m[2][i] === '{') depth++; else if (m[2][i] === '}' && --depth === 0) { end = i + 1; break; } }
    return { action: m[1], ...JSON.parse(m[2].slice(0, end).replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":')) };
  };
  const bad = (r) => r.issues.filter((x) => x.severity !== 'info');
  // the command applied to a copy of the model, judged by a fresh critique: must match its verified numbers
  const recheck = async (model, x) => {
    const copy = `${model}__v`;
    e.run('model_create', { ...structuredClone(e.models.get(model)), name: copy, overwrite: true, unwrap: false });
    await runTool(x.apply.tool, { ...x.apply.args, name: copy }, call);
    const r = crit(e, copy, { full: true });
    return { score: r.score, issues: bad(r).length };
  };
  const table = [];
  let commands = 0;
  for (const [name, parts] of Object.entries(corpus)) {
    make(e, name, parts);
    let last = -Infinity, rounds = 0, r;
    const scores = [], seen = new Set([JSON.stringify(e.models.get(name).parts)]);
    for (;;) {
      r = crit(e, name);
      assert.equal(typeof r.score, 'number', `${name}: scored (${r.verdict})`);
      assert.ok(r.score >= last, `${name} round ${rounds}: score ${r.score} < ${last}`);
      last = r.score;
      scores.push(r.score);
      for (const x of r.issues.filter((y) => y.fix_kind === 'command')) {
        commands++;
        assert.ok(x.verified && typeof x.verified.score_after === 'number', `${name}: a command carries verified`);
        const v = await recheck(name, x);
        assert.deepEqual(v, { score: x.verified.score_after, issues: x.verified.issues_after }, `${name} round ${rounds}: ${x.fix} re-checked`);
      }
      const b = bad(r);
      if (!b.length) break;
      const top = b[0];
      if (top.fix_kind !== 'command') { assert.ok(!top.apply, `${name}: advice has no apply`); break; }
      assert.ok(rounds < 6, `${name}: still ${JSON.stringify(b.map((x) => [x.id, x.fix_kind]))} after 6 rounds`);
      const { tool, args } = top.apply;
      assert.equal(tool, 'art_model');
      assert.deepEqual(firstCall(top.fix), JSON.parse(JSON.stringify(args)), `${name}: the fix text is the apply call`);
      for (const [k, patch] of Object.entries(args.set || {})) {
        if (patch === null) continue;
        const cur = e.run('model_info', { name }).parts_def.find((p, i) => p.name === k || String(i) === k);
        assert.ok(cur, `${name}: part ${k} exists`);
        const type = patch.type ?? cur.type;
        // on_hull is the ship kit's placement (kitparts.js), not in the part usage line
        for (const opt of Object.keys(patch)) if (!['type', 'name', 'target', 'parent', 'on_hull'].includes(opt)) assert.match(`${PART_DOCS[type]} ${PART_COMMON}`, new RegExp(`(^|[ ,{|(])${opt}\\??:`), `${name}: ${type} takes ${opt}`);
      }
      await runTool(tool, args, call);
      const h = JSON.stringify(e.models.get(name).parts);
      assert.ok(!seen.has(h), `${name}: round ${rounds} returns to an earlier state (a loop)`);
      seen.add(h);
      rounds++;
    }
    // a pass must be true: an independent brute-force oracle (small plain models: no kit, no on_hull)
    const def = e.models.get(name);
    const plain = !def.parts.some((p) => p && (ASSEMBLIES[p.type] || p.on_hull));
    if (r.verdict === 'pass' && plain) {
      const o = oracle(def, (n) => e.models.get(n));
      assert.deepEqual([o.detached, o.overlaps], [[], []], `${name}: pass, but the oracle finds detached / overlapping parts`);
    }
    table.push(`${name}: ${rounds} round${rounds === 1 ? '' : 's'}, ${r.verdict} (${scores.join(' -> ')})${bad(r).length ? `, ends with advice: ${bad(r)[0].id}` : ''}`);
  }
  t.diagnostic(`${table.length} models, ${commands} commands re-checked\n${table.join('\n')}`);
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
  assert.match(r.thresholds, /^prop \(class "spaceship" is not a known class; known: weapon, /);
  assert.equal(crit(e, 'odd', { checks: ['floating'], class: 'ship' }).thresholds, 'ship');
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
  make(e, 'fc', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [12, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5 }), box('C', [34, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5, boolean: 'union', target: 'B' })]);
  const r = crit(e, 'fc');
  assert.notEqual(r.verdict, 'pass');
  const [f] = of(r, 'floating');
  assert.equal(f.part, 'C', 'the stranded shell is named by the part that made it');
  assert.ok(Object.keys(f.apply.args.set).includes('C'), JSON.stringify(f.apply));
  // a floating target with a joined part: both move together
  make(e, 'fc2', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [30, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5 }), box('C', [34, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5, boolean: 'union', target: 'B' })]);
  const [g] = of(crit(e, 'fc2'), 'floating');
  assert.deepEqual(Object.keys(g.apply.args.set).sort(), ['B', 'C']);
});

test('review 2 #3 + #4: a move lands on true face contact (no z-fighting left); faces of overlapping parts are not z-fighting', () => {
  const e = engine();
  make(e, 'o3', [box('A', [0, 0, 0], { bevel: 1 }), box('B', [13, 0, 0], { bevel: 1 })]);
  const r = crit(e, 'o3');
  assert.equal(of(r, 'z_fighting').length, 0, 'the flush faces of an overlap are interpenetration, not z-fighting');
  assert.ok(r.metrics.z_fighting.overlapping_pairs >= 1 || r.metrics.z_fighting.pairs === 0);
  const [x] = of(r, 'interpenetration');
  assert.equal(x.measure.clear_move, 3, 'clear_move is the true depth');
  assert.deepEqual(x.apply.args.set, { B: { at: [16, 0, 0] } });
  e.run('model_update', x.apply.args);
  const after = crit(e, 'o3');
  assert.equal(after.issues.filter((y) => y.severity !== 'info').length, 0, JSON.stringify(after.issues));
});

test('review 2 #5: a remesh (it writes another model) is advice, never a command; kit open shells are not scored', () => {
  const e = engine();
  make(e, 'tb', [box('A', [0, 0, 0], { bevel: 1, broken: true })]);
  const r = crit(e, 'tb', { checks: ['open_mesh'] });
  for (const x of of(r, 'open_mesh')) { assert.equal(x.fix_kind, 'advice'); assert.equal(x.apply, undefined); assert.match(x.fix, /art_model remesh .*critique that one/); }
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
  assert.match(y.fix, /no union: "G" is see-through/);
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
  make(e, 'rig', [box('body', [0, 0, 0], { bevel: 1 }), box('arm', [0, 6, 0], { w: 48, h: 4, d: 4, bevel: 0.5, parent: 'body' })]);
  const [x] = of(crit(e, 'rig'), 'interpenetration');
  assert.doesNotMatch(JSON.stringify(x.apply ?? {}), /union/, 'a parented part stays a part');
  make(e, 'oh', [{ type: 'hull', name: 'H', length: 96, width: 32, height: 16, color: '#888888' }, box('P', [0, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5, on_hull: { hull: 'H', t: 0.5, u: 0, lift: -4 } })]);
  const [o] = of(crit(e, 'oh'), 'interpenetration');
  assert.equal(o.fix_kind, 'command', o.fix);
  assert.ok(o.apply.args.set.P.on_hull && o.apply.args.set.P.on_hull.lift > -4, JSON.stringify(o.apply));
});
