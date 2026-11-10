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
const hasFix = (x) => assert.ok(typeof x.fix === 'string' && x.fix.length > 10, `${x.id} has a fix`);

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
  assert.match(x.fix, /set:\{"[AB]":\{at:\[/);
  assert.match(x.fix, /boolean:"union"/);
  // both suggested fixes, applied, clear the overlap without leaving a floating part
  const at = JSON.parse(x.fix.match(/at:(\[[^\]]+\])/)[1]), who = x.fix.match(/set:\{"([AB])"/)[1];
  e.run('model_update', { name: 'ov', set: { [who]: { at } } });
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
  assert.match(x.fix, /set:\{"H":\{caps:true\}\}/);
  make(e, 'closed', [hull()]);
  const p = crit(e, 'closed', { checks: ['open_mesh'] });
  assert.equal(of(p, 'open_mesh').length, 0, JSON.stringify(p.issues));
  assert.equal(p.metrics.open_mesh.closed, 1);
  make(e, 'tube', [{ type: 'tube', name: 'T', from: [0, 0, 0], to: [0, 20, 0], r: 3, caps: false, color: '#888888' }]);
  assert.match(of(crit(e, 'tube', { checks: ['open_mesh'] }), 'open_mesh')[0].fix, /caps:true/);
});

test('pixel style: geometry issues are info and do not lower the score; smooth scores them', () => {
  const e = engine();
  make(e, 'ov', [box('A', [0, 0, 0]), box('B', [12, 0, 0]), box('F', [60, 0, 0])]);
  const px = e.run('asset_critique', { name: 'ov' });
  assert.equal(px.style, 'pixel', 'no style = pixel');
  assert.ok(px.issues.length >= 3);
  assert.ok(px.issues.every((x) => x.severity === 'info'), 'info only');
  assert.equal(px.score, 100);
  assert.equal(px.verdict, 'pass');
  assert.match(px.next, /style:"smooth"/);
  const sm = crit(e, 'ov');
  assert.equal(sm.style, 'smooth');
  assert.ok(sm.score < 100 && sm.issues.some((x) => x.severity === 'error'));
  assert.equal(sm.verdict, 'fail');
  assert.match(sm.next, /^Fix the errors first/);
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
    if (style === 'pixel') { assert.equal(r.score, 100); assert.ok(r.issues.every((x) => x.severity === 'info')); }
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
  await assert.rejects(runTool('art_asset', { action: 'critique', name: 'ov', parts: [] }, call), /unknown argument "parts" \(critique takes: name, checks, full, style, class, view, max_triangles, budget_ms\)/);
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
