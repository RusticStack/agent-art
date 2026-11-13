// Z3: the place critique measures richness, not only "no defect found" (limits P1, P6), reads the parts of a place
// built from a drawn plan for what they are (trees, railings, paint, a skyline backdrop, a crowd), and the sharp-edges
// check leaves foliage alone (P5). Fixtures: test/fixtures/z3-places.js, three made-up landing places.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildTier } from './fixtures/z3-places.js';
import { planeStats, richnessCap } from '../src/scene/critique/richness.js';
import { planRoles } from '../src/scene/critique/planroles.js';
import { classifyPart } from '../src/scene/critique/parts.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-z3c-')) });
const all = (e, name) => { let p = e.run('asset_critique', { name }); const out = [...p.findings]; const first = p; while (p.more) { p = e.run('asset_critique', { name, offset: out.length }); out.push(...p.findings); } return { r: first, all: out }; };

let T = null;
function tiers() {
  if (T) return T;
  const e = engine();
  T = { e, c: [0, 1, 2].map((t) => { buildTier(e, t); return all(e, `z3_tier${t}`); }) };
  return T;
}

test('Z3 P1 P6: three richness tiers score at least 10 apart; the dressed slab with boxes has few defects and is still held down', () => {
  const { c } = tiers();
  const [s0, s1, s2] = c.map((x) => x.r.score), m = c.map((x) => x.r.measures);
  assert.ok(s1 - s0 >= 10 && s2 - s1 >= 10, `scores ${s0} / ${s1} / ${s2}`);
  // tier 1 is the case of the limit: almost no defect found (the old score), and not a good place
  assert.ok(m[1].defects >= 85, `tier 1 defect score ${m[1].defects}`);
  assert.ok(s1 <= 80 && s1 < m[1].defects - 8, `tier 1 score ${s1} (defects ${m[1].defects})`);
  assert.equal(c[1].r.verdict, 'needs_work');
  assert.ok(s2 >= 88, `the drawn place ${s2}`);
  assert.match(m[1].richness, /^\d+ \(score cap \d+\): forms 0 /);
  // richness itself is far apart
  const rs = m.map((x) => Number(/^(\d+) \(/.exec(x.richness)[1]));
  assert.ok(rs[0] <= 15 && rs[1] <= 50 && rs[2] >= 80 && rs[1] - rs[0] >= 15, `richness ${rs}`);
});

test('Z3 P1: the reply names what is missing (plain boxes, a plain floor, depth layers), each with what to draw', () => {
  const { c } = tiers();
  const rich = (k) => c[k].all.filter((f) => f.check === 'richness');
  const f1 = rich(1);
  const boxy = f1.find((f) => /2 of 2 big forms are plain boxes: terminal has [\d.]+ distinct faces per 100 m2/.test(f.message));
  assert.ok(boxy && boxy.severity === 'warning' && /blueprint\.buildings.*facade.*roof/.test(boxy.suggest), JSON.stringify(f1.map((f) => f.message)));
  assert.deepEqual(boxy.at_m, [-16, -11.5]);
  assert.ok(f1.some((f) => /the floor is plain: one level; no laid pattern \(paving, deck, panels\); one floor colour, no markings/.test(f.message) && /marking zones/.test(f.suggest)));
  assert.ok(f1.some((f) => /depth layers missing: .*no edge.*nothing beyond the floor/.test(f.message)));
  assert.ok(rich(0).length >= 4, 'the bare slab lacks everything');
  assert.deepEqual(rich(2).filter((f) => f.severity === 'warning'), [], 'the drawn place has no weak cue');
  assert.ok(c[2].r.checked.includes('richness'));
  assert.ok(JSON.stringify(c[1].r).length <= 2900, `reply ${JSON.stringify(c[1].r).length} chars`);
});

test('Z3: a place built from a plan is read for what it is (trees are plants, the skyline is a backdrop, the crowd is people)', () => {
  const { e, c } = tiers();
  const m = c[2].r.measures;
  // the floor is the drawn apron (52 x 36 m = 1872 m2), not the apron plus the roofs of the far blocks (it read 2988)
  assert.ok(Math.abs(m.floor_m2 - 1872) <= 0.06 * 1872, `floor ${m.floor_m2} m2`);
  assert.ok(m.vegetation >= 0.02, `vegetation ${m.vegetation}`);
  assert.ok(!c[2].all.some((f) => /no plants at all/.test(f.message)));
  // (the tower, the terminal and the tallest trees; not the nine far blocks)
  assert.ok(m.landmarks >= 1 && m.landmarks <= 3, `landmarks ${m.landmarks}`);
  assert.ok(!c[2].all.some((f) => /named canopy but height/.test(f.message)), 'a thin canopy slab on a facade is judged by its clearance');
  const role = planRoles(e.models.get('z3_tier2'));
  assert.equal(role({ id: 'pl:far_3_tier0_wall' }), 'backdrop');
  assert.equal(role({ id: 'pl:queue_2_legs' }), 'figure');
  assert.equal(role({ id: 'pl:far_side' }), null);
  assert.equal(role({ id: 'pl:terminal_front' }), null);
  assert.equal(planRoles({ blueprint: { plan: { zones: [{ id: 'a', kind: 'level' }] } } }), null);
  const by = () => undefined, dim = { h: 5, w: 3, d: 3 };
  assert.deepEqual(classifyPart({ type: 'drawn_tree' }, dim, by), { cat: 'plant', plant: 'tree' });
  assert.deepEqual(classifyPart({ type: 'tufts' }, { h: 0.3, w: 2, d: 2 }, by), { cat: 'plant', plant: 'grass' });
  assert.deepEqual(classifyPart({ type: 'fence' }, { h: 1.1, w: 20, d: 0.1 }, by), { cat: 'railing' });
  assert.deepEqual(classifyPart({ type: 'marking' }, { h: 0.01, w: 20, d: 0.3 }, by), { cat: 'paint' });
  assert.deepEqual(classifyPart({ type: 'terrace' }, { h: 0.8, w: 16, d: 8 }, by), { cat: 'floor' });
  assert.deepEqual(classifyPart({ type: 'plate' }, { h: 40, w: 12, d: 12 }, by, 'backdrop'), { cat: 'backdrop' });
});

test('Z3: planeStats counts distinct faces (a box has 6 however it is cut up); the cap runs from 60 to 100', () => {
  const quad = (a, b, c2, d) => [...a, ...b, ...c2, ...a, ...c2, ...d];
  const box = [
    ...quad([0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]), ...quad([0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]),
    ...quad([0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]), ...quad([1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]),
    ...quad([0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]), ...quad([0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]),
  ].map((v) => v * 32);
  const st = planeStats(Float64Array.from(box), null, 32);
  assert.equal(st.planes, 6);
  assert.ok(Math.abs(st.area - 6) < 1e-9);
  assert.equal(richnessCap(0), 60);
  assert.equal(richnessCap(50), 80);
  assert.equal(richnessCap(100), 100);
});

// ---------- P5 ----------
const sharpOf = (e, name) => { const r = e.run('asset_critique', { name, reply: 'full' }); return { r, sharp: (r.issues || []).filter((i) => /razor-sharp/.test(i.message || '')) }; };

test('Z3 P5: a rounded hedge and a flower bed pass the sharp-edges check; foliage is counted, not judged; hard parts still are', () => {
  const e = engine();
  const mk = (name, part, extra = {}) => e.run('model_create', { name, style: 'smooth', class: 'prop', parts: [part], ...extra });
  mk('hedge_round', { type: 'hedge', path: [[-3, 0], [3, 0]], h: 1.1, style: 'rounded' });
  mk('bed_kerb', { type: 'flower_bed', r: 1.3, kerb: { bevel: 0.02 } });
  mk('bed_plain', { type: 'flower_bed', r: 1.3 });
  mk('bed_square', { type: 'flower_bed', r: 1.3, kerb: true });
  mk('crate', { type: 'box', w: 1, h: 1, d: 1 });
  for (const n of ['hedge_round', 'bed_kerb', 'bed_plain']) {
    const { r, sharp } = sharpOf(e, n);
    assert.deepEqual(sharp.map((i) => i.message), [], n);
    assert.equal(r.score, 100, `${n} score ${r.score}`);
    assert.ok(r.metrics.sharp_edges.foliage_len > 5, `${n}: foliage edges are counted (${JSON.stringify(r.metrics.sharp_edges.foliage_len)})`);
  }
  // the kerb is a hard part: with kerb.bevel its top edges are chamfered (2 cm), so most of its hard-edge length is bevelled
  const k = sharpOf(e, 'bed_kerb').r.metrics.sharp_edges;
  assert.ok(k.bevelled_len > 2 * k.sharp_len && k.share < 0.3, JSON.stringify(k));
  // the square rim stays the default (the pixel and smooth styles build the same geometry), and it is still judged
  assert.equal(sharpOf(e, 'bed_square').sharp.length, 1);
  assert.equal(sharpOf(e, 'crate').sharp.length, 1);
  assert.match((() => { try { mk('bad', { type: 'flower_bed', r: 1.3, kerb: { bevel: -1 } }); } catch (err) { return err.message; } return ''; })(), /kerb\.bevel must be a length >= 0/);
});

test('Z3 P5: the default kerb is the square rim in both styles (same triangles as before); kerb.bevel is a length', () => {
  const e = engine();
  const tri = (name) => e.run('model_info', { name }).triangles;
  e.run('model_create', { name: 'px', parts: [{ type: 'flower_bed', r: 42, kerb: true, seed: 2 }] });
  e.run('model_create', { name: 'px0', parts: [{ type: 'flower_bed', r: 42, kerb: { bevel: 0 }, seed: 2 }] });
  assert.equal(tri('px'), tri('px0'), 'pixel default = the square rim');
  e.run('model_create', { name: 'sm', style: 'smooth', parts: [{ type: 'flower_bed', r: 1.3, kerb: true, seed: 2 }] });
  e.run('model_create', { name: 'sm0', style: 'smooth', parts: [{ type: 'flower_bed', r: 1.3, kerb: { bevel: 0 }, seed: 2 }] });
  e.run('model_create', { name: 'sm3', style: 'smooth', parts: [{ type: 'flower_bed', r: 1.3, kerb: { bevel: 0.03 }, seed: 2 }] });
  assert.equal(tri('sm'), tri('sm0'), 'smooth default = the square rim');
  assert.ok(tri('sm3') > tri('sm0'), 'the chamfer adds two strips per segment');
  e.run('model_create', { name: 'px1', parts: [{ type: 'flower_bed', r: 42, kerb: { bevel: 1 }, seed: 2 }] });
  assert.equal(tri('px1') - tri('px0'), tri('sm3') - tri('sm0'), 'the same chamfer in the pixel style (1 px)');
});
