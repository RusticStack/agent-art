// E8: the place critique (art_asset critique on a scene). Fixtures are real places from the evidence definitions:
// the E1 plaza (spike SE components), the E2 ring plaza and the E4 garden from the help, each check with a failing
// and a passing place; verified fixes applied literally make their finding go; the reply is bounded, paged from the
// cache and deterministic; art_model check never prints a long move as a fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { MAP_W, MAP_H } from '../src/scene/critique/map.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SE = path.join(REPO, 'docs/plans/spikes/SE/defs'), E1 = path.join(REPO, 'docs/plans/evidence/E1/defs'), E2 = path.join(REPO, 'docs/plans/evidence/E2/defs');
const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e8-'));
const run = (e, a) => { const { action, ...rest } = a; return e.run(`model_${action}`, rest); };
const SM = { style: 'smooth' };
const DOC = fs.readFileSync(path.join(REPO, 'src/docs.js'), 'utf8');
const GARDEN = DOC.slice(DOC.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 5).map((l) => JSON.parse(l.trim()));

/** One engine with the E1 plaza (fixed by the check's own fixes), the E2 ring plaza model and the E4 garden pieces. */
let E = null;
function kit() {
  if (E) return E;
  const e = new Engine({ home: tmp() });
  for (const d of ['platform', 'canopy', 'shelter', 'tower', 'terrace', 'flower', 'tree_blossom', 'tree_cypress', 'tree_round', 'bench', 'lamp', 'info', 'sign', 'glowrock', 'landing', 'farplat', 'ship', 'ship_livery']) run(e, rd(path.join(SE, `${d}.json`)));
  run(e, rd(path.join(E1, 'planter_bed.json')));
  run(e, rd(path.join(E2, 'ring_plaza.json')));
  for (const c of GARDEN) run(e, c);
  // the E1 plaza as authored (e1_raw), and with the check's printed fixes applied (the E1 evidence loop): its hard errors gone
  run(e, { ...rd(path.join(E1, 'scene.json')), name: 'e1_raw' });
  run(e, rd(path.join(E1, 'scene.json')));
  for (let r = 0; r < 5; r++) {
    const c = e.run('model_check', { name: 'e1_plaza' });
    const fixes = c.issues.filter((x) => x.fix).map((x) => x.fix);
    if (c.pass || !fixes.length) break;
    const u = { name: 'e1_plaza' };
    for (const f of fixes) { if (f.set) u.set = { ...(u.set || {}), ...f.set }; if (f.remove) u.remove = [...(u.remove || []), ...f.remove]; }
    e.run('model_update', u);
  }
  return (E = e);
}
/** Every finding of a critique (all pages). */
function critique(e, name, extra = {}) {
  const r = e.run('asset_critique', { name, ...extra });
  const all = [...r.findings];
  for (let page = r; page.more;) { page = e.run('asset_critique', { name, offset: all.length }); all.push(...page.findings); }
  return { r, all, has: (check, re) => all.find((f) => f.check === check && re.test(f.message)) };
}
const place = (e, name, parts, scene = {}) => e.run('model_create', { name, ...SM, overwrite: true, scene: { ground: 'deck', seed: 1, ...scene }, parts: [{ type: 'model', model: 'ring_plaza', name: 'deck' }, ...parts] });
/** Apply a printed fix literally (the fields go into one art_model update). */
const apply = (e, name, fix) => e.run('model_update', { name, ...fix });

test('a scene gets the place critique: score, findings, measures, a bounded text plan, next; plain models as before', () => {
  const e = kit();
  const { r, all } = critique(e, 'e1_plaza');
  assert.equal(r.kind, 'place');
  assert.ok(r.score >= 1 && r.score <= 100, `score ${r.score}`);
  assert.deepEqual(r.checked, ['layout', 'repetition', 'scale', 'hierarchy', 'palette', 'composition', 'sightline', 'circulation']);
  assert.ok(r.plan.rows.length <= MAP_H && r.plan.rows.every((x) => x.length <= MAP_W), 'plan within 36 x 16');
  assert.match(r.plan.key, /@ landmark/);
  assert.ok(JSON.stringify(r).length <= 2600, `reply ${JSON.stringify(r).length} chars`);
  for (const f of all) assert.ok(f.fix || f.suggest, `finding ${f.n} has a fix or a suggestion`);
  assert.ok(typeof r.next === 'string' && r.next.length > 20);
  // the E1 plaza (after its check fixes) is a good place: no error, a landmark, a focal point in an eye shot
  assert.ok(!all.some((f) => f.severity === 'error'), all.filter((f) => f.severity === 'error').map((f) => f.message).join('; '));
  assert.ok(r.score >= 75, `score ${r.score}`);
  // a model that is not a scene is critiqued as before (geometry checks), and plan is refused there
  const m = e.run('asset_critique', { name: 'se_bench' });
  assert.equal(m.kind, undefined);
  assert.ok(Array.isArray(m.issues));
  assert.throws(() => e.run('asset_critique', { name: 'se_bench', plan: true }), /plan .* is for scenes/);
  assert.throws(() => e.run('asset_critique', { name: 'e1_plaza', checks: ['layout'] }), /a scene takes name, offset and plan/);
});

test('pages come from the cache, plan:true returns the ringed plan image, two engines give the same reply', () => {
  const e = kit();
  const a = e.run('asset_critique', { name: 'e1_plaza' });
  const t0 = performance.now();
  const b = e.run('asset_critique', { name: 'e1_plaza' });
  assert.ok(performance.now() - t0 < 200, 'a repeated critique is a cache read');
  assert.deepEqual(a, b);
  const img = e.run('asset_critique', { name: 'e1_plaza', plan: true });
  assert.ok(Buffer.isBuffer(img.image) && img.image.length > 1000);
  assert.deepEqual({ ...img, image: undefined }, { ...a, image: undefined });
  const e2 = new Engine({ home: e.home });
  assert.deepEqual(e2.run('asset_critique', { name: 'e1_plaza' }), a);
});

test('layout: an empty deck with one tree fails, the garden passes', () => {
  const e = kit();
  e.run('model_create', { name: 'slab3', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 40, d: 30, thickness: 0.6 }] });
  e.run('model_create', { name: 'lonely', ...SM, overwrite: true, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'slab3', name: 'deck' }, { type: 'model', model: 'sakura', name: 'tree', at: [3, 0, 2] }] });
  const bad = critique(e, 'lonely');
  assert.ok(bad.has('layout', /mostly empty/), bad.all.map((x) => x.message).join('; '));
  // the undressed ring plaza (architecture only) is reported half empty too
  place(e, 'bare_ring', []);
  assert.ok(critique(e, 'bare_ring').has('layout', /mostly empty/));
  const good = critique(e, 'garden');
  assert.ok(!good.has('layout', /mostly empty|cluttered/), good.all.map((f) => f.message).join('; '));
});

test('layout: clutter everywhere fails with a verified thinning; applied, the clutter goes', () => {
  const e = kit();
  place(e, 'clutter', [{ type: 'scatter', name: 'benches', model: 'se_bench', on: 'deck', count: 260, min_distance: 1.6, seed: 2 }, { type: 'scatter', name: 'rocks', model: 'se_glowrock', on: 'deck', count: 120, min_distance: 1.5, seed: 3 }]);
  const bad = critique(e, 'clutter');
  const f = bad.has('layout', /cluttered/);
  assert.ok(f, bad.all.map((x) => x.message).join('; '));
  assert.ok(f.fix && f.fix.set, 'a verified fix');
  apply(e, 'clutter', f.fix);
  assert.ok(!critique(e, 'clutter').has('layout', /cluttered/), 'the fix removed the clutter');
});

test('layout: grass scattered over a canopy lands on its top; the verified avoid keeps it on the deck', () => {
  const e = kit();
  place(e, 'roofgrass', [{ type: 'scatter', name: 'grass', model: 'se_flower', count: 400, min_distance: 0.5, seed: 4 }]);
  const bad = critique(e, 'roofgrass');
  const f = bad.has('layout', /sit on tops nobody walks on/);
  assert.ok(f, bad.all.map((x) => x.message).join('; '));
  assert.ok(f.fix, `fix (note ${f.note})`);
  apply(e, 'roofgrass', f.fix);
  assert.ok(!critique(e, 'roofgrass').has('layout', /sit on tops nobody walks on/));
  // the passing place: the plaza's flowers stand on the planters they were told to (on:[beds])
  assert.ok(!critique(e, 'e1_plaza').has('layout', /tops nobody walks on/));
});

test('repetition: a row of identical trees and a lamp grid fail (jitter and variants verified); the garden mixes variants and passes', () => {
  const e = kit();
  place(e, 'posts', [
    { type: 'model', model: 'sakura', name: 'row', at: [0, 0, 16], repeat: { row: { count: 8, step: 3.5 } } },
    { type: 'scatter', name: 'grove', model: 'sakura', on: 'deck', count: 22, min_distance: 3, avoid: ['row'], seed: 5 },
    { type: 'model', model: 'se_lamp', name: 'lamp', at: [0, 0, -2], repeat: { grid: { count: [4, 3], step: [4, 4] } } },
  ]);
  const bad = critique(e, 'posts');
  const posts = bad.has('repetition', /planted like posts/), vars = bad.has('repetition', /no variants/), grid = bad.has('repetition', /on a grid/);
  assert.ok(posts && vars && grid, bad.all.map((x) => x.message).join('; '));
  assert.ok(posts.fix?.set?.row?.repeat?.jitter > 0, 'jitter fix');
  assert.ok(vars.fix?.set?.grove?.models?.['sakura.v2'], 'variants fix');
  apply(e, 'posts', { set: { ...posts.fix.set, ...vars.fix.set } });
  const after = critique(e, 'posts');
  assert.ok(!after.has('repetition', /planted like posts|no variants/), after.all.map((x) => x.message).join('; '));
  assert.ok(!critique(e, 'garden').has('repetition', /./));
});

test('repetition: a mirror-perfect place fails, the plaza does not', () => {
  const e = kit();
  // (mirror:["x","z"] makes the x and the z copy only; a group inside a group mirrors all four quarters)
  place(e, 'mirror', [{ type: 'group', name: 'half', mirror: ['z'], parts: [{ type: 'group', name: 'quad', mirror: ['x'], parts: [
    { type: 'model', model: 'se_bench', name: 'b1', at: [9, 0, 9] }, { type: 'model', model: 'se_lamp', name: 'l1', at: [6, 0, 12] }, { type: 'model', model: 'se_bench', name: 'b2', at: [16, 0, 4] }] }] }]);
  assert.ok(critique(e, 'mirror').has('repetition', /mirror-perfect/));
  assert.ok(!critique(e, 'e1_plaza').has('repetition', /mirror-perfect/));
  assert.ok(critique(e, 'mirror').r.measures.symmetry[0] >= 0.9);
});

test('scale: a bench at twice its size fails with a verified scale; the plaza benches pass', () => {
  const e = kit();
  place(e, 'giant', [{ type: 'model', model: 'se_bench', name: 'bench', at: [12, 0, 12], scale: 2 }]);
  const bad = critique(e, 'giant');
  const f = bad.has('scale', /seat height/);
  assert.ok(f && f.severity === 'warning', bad.all.map((x) => x.message).join('; '));
  assert.ok(f.fix?.set?.bench?.scale < 1.2, 'scale fix');
  apply(e, 'giant', f.fix);
  assert.ok(!critique(e, 'giant').has('scale', /seat height/));
  const ok = critique(e, 'e1_plaza').all.filter((x) => x.check === 'scale' && x.severity !== 'info');
  assert.deepEqual(ok, []);
});

test('hierarchy: a flat deck with two benches has no landmark, no large form, no plants; the plaza has its tower', () => {
  const e = kit();
  e.run('model_create', { name: 'slab', ...SM, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 30, d: 24, thickness: 0.6 }] });
  e.run('model_create', { name: 'flatplace', ...SM, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'slab', name: 'deck' }, { type: 'model', model: 'se_bench', name: 'b', at: [4, 0, 4] }, { type: 'model', model: 'se_bench', name: 'c', at: [-4, 0, 4] }] });
  const flat = critique(e, 'flatplace');
  assert.ok(flat.has('hierarchy', /no landmark/) && flat.has('hierarchy', /no large forms/) && flat.has('hierarchy', /no plants/), flat.all.map((x) => x.message).join('; '));
  const good = critique(e, 'e1_plaza');
  assert.equal(good.r.measures.landmarks, 1);
  assert.ok(!good.has('hierarchy', /no landmark|no large|no plants|flat:/));
});

test('palette: eight loud colours fail the neutral budget; the plaza has one main colour', () => {
  const e = kit();
  e.run('model_create', { name: 'slab', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 30, d: 24, thickness: 0.6, color: '#d94040' }] });
  const cols = ['#e03a3a', '#3a6ee0', '#e0c23a', '#3ae07a', '#c03ae0', '#e0803a', '#3ad6e0', '#8a3ae0'];
  cols.forEach((c, i) => e.run('model_create', { name: `blk${i}`, ...SM, overwrite: true, parts: [{ type: 'box', w: 4, h: 3, d: 4, color: c }] }));
  e.run('model_create', { name: 'loud', ...SM, overwrite: true, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'slab', name: 'deck' }, ...cols.map((c, i) => ({ type: 'model', model: `blk${i}`, name: `k${i}`, at: [-12 + (i % 4) * 8, 0, i < 4 ? -6 : 6] }))] });
  const bad = critique(e, 'loud');
  assert.ok(bad.has('palette', /busy palette|no dominant|too loud/), bad.all.map((x) => x.message).join('; '));
  assert.ok(!critique(e, 'e1_plaza').all.some((f) => f.check === 'palette' && f.severity !== 'info'));
});

test('composition: the lonely deck has dead eye shots; the plaza has a focal point', () => {
  const e = kit();
  e.run('model_create', { name: 'slab2', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 40, d: 30, thickness: 0.6 }] });
  e.run('model_create', { name: 'bare', ...SM, overwrite: true, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'slab2', name: 'deck' }, { type: 'model', model: 'sakura', name: 'tree', at: [3, 0, 2] }] });
  const bad = critique(e, 'bare');
  assert.ok(bad.has('composition', /eye shots are dead/), bad.all.map((x) => x.message).join('; '));
  const good = critique(e, 'e1_plaza');
  assert.ok(good.r.measures.eye.some((s) => s.focal), JSON.stringify(good.r.measures.eye));
  assert.ok(!good.has('composition', /no focal point/));
});

test('sightline: a wall 3 m in front of the entrance hides the landmark; without it the tower is in view', () => {
  const e = kit();
  e.run('model_create', { name: 'wall', ...SM, overwrite: true, parts: [{ type: 'box', w: 8, h: 5, d: 0.4, color: '#cccccc' }] });
  const def = rd(path.join(E1, 'scene.json'));
  // the promenade starts at [29, 1.2] and runs west to the tower: a wall across it 3 m in
  e.run('model_create', { ...def, name: 'walled', parts: [...def.parts, { type: 'model', model: 'wall', name: 'blind', at: [26, 0, 1.0], yaw: 90 }] });
  const bad = critique(e, 'walled');
  const f = bad.has('sightline', /hidden by blind/);
  assert.ok(f && f.severity === 'warning', bad.all.map((x) => x.message).join('; '));
  assert.equal(critique(e, 'e1_plaza').r.measures.sightlines, '1/1');
});

test('circulation: a dead-end, too narrow path fails; the plaza paths pass', () => {
  const e = kit();
  place(e, 'deadend', [{ type: 'model', model: 'se_bench', name: 'b', at: [16, 0, -8] }], { paths: [{ name: 'spur', points: [[0, 21], [0, 15]], width: 1 }] });
  const bad = critique(e, 'deadend');
  assert.ok(bad.has('circulation', /ends nowhere/) && bad.has('circulation', /1 m wide/), bad.all.map((x) => x.message).join('; '));
  const ok = critique(e, 'e1_raw').all.filter((f) => f.check === 'circulation' && f.severity !== 'info');
  assert.deepEqual(ok.map((f) => f.message), []);
  // the check's overlap fix moves the landing pad 4.9 m off its deck edge: legal, and the critique sees the cut walk
  assert.ok(critique(e, 'e1_plaza').has('circulation', /not reachable/));
});

test('art_model check never prints a long move: a lamp 17 m off the deck gets its copy removed, not moved back', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'pad', ...SM, class: 'structure', parts: [{ type: 'box', w: 12, h: 0.4, d: 12, at: [0, -0.4, 0], color: '#dddddd' }] });
  e.run('model_create', { name: 'pole', ...SM, parts: [{ type: 'cylinder', r: 0.08, h: 3, segments: 6, color: '#888888' }] });
  e.run('model_create', { name: 'longrow', ...SM, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'pad', name: 'deck' }, { type: 'model', model: 'pole', name: 'lamp', at: [12, 0, 0], repeat: { row: { count: 3, step: 11 } } }] });
  const c = e.run('model_check', { name: 'longrow' });
  const off = c.issues.filter((x) => x.issue === 'off_ground');
  assert.ok(off.length >= 1, JSON.stringify(c.issues));
  for (const x of off) {
    const mv = x.fix?.set && Object.values(x.fix.set).find((v) => v.move)?.move;
    if (mv) assert.ok(Math.hypot(mv[0], mv[2]) <= 4.0001, `move ${JSON.stringify(mv)} is a nudge (2 m, or 2 m more back onto the ground)`);
    else assert.ok(x.fix?.remove || /too far/.test(x.note), JSON.stringify(x));
  }
});

test('a 5,000-instance place is critiqued in under 5 s', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'deck', ...SM, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 80, d: 60, thickness: 0.6 }] });
  e.run('model_create', { name: 'tuft', ...SM, parts: [{ type: 'grass', seed: 1 }] });
  e.run('model_create', { name: 'crate', ...SM, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
  e.run('model_create', { name: 'tower', ...SM, class: 'structure', parts: [{ type: 'glass_tower', w: 8, h: 30 }] });
  e.run('model_create', { name: 'tree', ...SM, parts: [{ type: 'tree', kind: 'blossom', h: 5, seed: 2, detail: 'low' }] });
  e.run('model_create', { name: 'big', ...SM, scene: { ground: 'deck', seed: 1, paths: [{ name: 'walk', points: [[-38, 0], [38, 0]], width: 3 }] }, parts: [
    { type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'tower', name: 'tower', at: [20, 0, -15] },
    { type: 'scatter', name: 'grass', model: 'tuft', count: 4000, min_distance: 0.3, avoid: ['walk', 'tower'], seed: 3 },
    { type: 'scatter', name: 'crates', model: 'crate', count: 900, avoid: ['walk', 'tower'], seed: 4 },
    { type: 'scatter', name: 'trees', model: 'tree', count: 100, min_distance: 3, avoid: ['walk', 'tower'], seed: 5 }] });
  const t0 = performance.now();
  const r = e.run('asset_critique', { name: 'big' });
  const ms = performance.now() - t0;
  assert.ok(ms < 5000, `critique ${Math.round(ms)} ms`);
  assert.ok(JSON.stringify(r).length <= 2600);
  assert.equal(r.measures.landmarks, 1, 'the tower among grass is the landmark');
});
