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
const KIT_FIXES = []; // every fix the check printed for the E1 plaza, as applied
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
    KIT_FIXES.push(...fixes);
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
  assert.deepEqual(r.checked, ['layout', 'repetition', 'scale', 'hierarchy', 'palette', 'richness', 'composition', 'sightline', 'circulation']); // (Z3: + richness)
  assert.ok(r.plan.rows.length <= MAP_H && r.plan.rows.every((x) => x.length <= MAP_W), 'plan within 36 x 16');
  assert.match(r.plan.key, /@ landmark/);
  // (page 1 always carries the top three findings with their fixes and the next action: about 2,500 characters)
  assert.ok(JSON.stringify(r).length <= 2800, `reply ${JSON.stringify(r).length} chars`);
  assert.ok(r.findings.length >= Math.min(3, all.length), 'the top three findings are on page 1');
  // the plan maps at_m onto its cells: a ringed finding number sits in the cell its at_m names
  const pl = r.plan || e.run('asset_critique', { name: 'e1_plaza', offset: r.findings.length }).plan;
  assert.ok(pl && pl.origin_m && pl.cell_m && /origin_m/.test(pl.grid));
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
  assert.ok(bad.has('layout', /bare test deck|mostly empty/), bad.all.map((x) => x.message).join('; '));
  // the undressed ring plaza (architecture only) is reported empty and undressed, and says so plainly
  place(e, 'bare_ring', []);
  const ring = critique(e, 'bare_ring');
  assert.ok(ring.has('layout', /bare test deck|mostly empty/) && ring.has('hierarchy', /nothing at human scale/), ring.all.map((x) => x.message).join('; '));
  // marking the whole bare deck open does not make it a place: 35% at most counts, and the critique says so
  e.run('model_create', { name: 'opendeck', ...SM, overwrite: true, scene: { ground: 'deck', seed: 1, open: [[[-20, -15], [20, -15], [20, 15], [-20, 15]]] }, parts: [{ type: 'model', model: 'slab3', name: 'deck' }, { type: 'model', model: 'sakura', name: 'tree', at: [3, 0, 2] }] });
  const op = critique(e, 'opendeck');
  assert.ok(op.has('layout', /declared open/), op.all.map((x) => x.message).join('; '));
  assert.ok(op.r.score <= bad.r.score + 3, `open ${op.r.score} vs bare ${bad.r.score}`);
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
  // F1 (scatter prefers walk-tagged surfaces and leaves roofs and crowns out): grass over the ring plaza no longer reaches its
  // canopy by default, which is the better placement; the finding still fires where a raised top is an ordinary surface
  // (a mezzanine slab 3 m up on posts, no walk area tagged), so the check is exercised there
  place(e, 'ringgrass', [{ type: 'scatter', name: 'grass', model: 'se_flower', count: 400, min_distance: 0.5, seed: 4 }]);
  assert.ok(!critique(e, 'ringgrass').has('layout', /sit on tops nobody walks on/), 'default grass stays off the canopy');
  e.run('model_create', { name: 'mezz', ...SM, unwrap: false, overwrite: true, class: 'structure', parts: [{ type: 'box', w: 30, h: 0.5, d: 24, color: '#cccccc' }, { type: 'box', w: 12, h: 0.3, d: 12, at: [0, 3.2, 0], color: '#bbbbbb' }, ...[[-5, -5], [5, -5], [-5, 5], [5, 5]].map(([x, z]) => ({ type: 'box', w: 0.4, h: 3, d: 0.4, at: [x, 0.5, z], color: '#999999' }))] });
  e.run('model_create', { name: 'roofgrass', ...SM, unwrap: false, overwrite: true, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'mezz', name: 'deck' }, { type: 'scatter', name: 'grass', model: 'se_flower', count: 300, min_distance: 0.5, seed: 4 }] });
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
  assert.ok(good.r.measures.eye.some((s) => /focal /.test(s)), JSON.stringify(good.r.measures.eye));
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
  // E8 regression: the check never moves the landing pad (a walk surface joined to its bridge) to clear a lamp;
  // the lamp copy gives way, and the fixed plaza stays reachable
  assert.ok(KIT_FIXES.length > 0);
  assert.ok(!KIT_FIXES.some((f) => f.set && f.set.landing), JSON.stringify(KIT_FIXES));
  assert.ok(!critique(e, 'e1_plaza').has('circulation', /not reachable|cut off/));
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

test('a 5,000-instance place is critiqued in under 5 s of CPU time (wall clock under 10 s on a loaded machine)', () => {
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
  // (the work is measured as this process's CPU time, which other processes on the machine do not inflate; the wall
  // clock gets a loose bound for the I/O; idle-run numbers are in docs/plans/evidence/E8/notes.md)
  const t0 = performance.now(), c0 = process.cpuUsage();
  const r = e.run('asset_critique', { name: 'big' });
  const c1 = process.cpuUsage(c0), ms = performance.now() - t0, cpu = (c1.user + c1.system) / 1000;
  assert.ok(cpu < 5000, `critique ${Math.round(cpu)} ms CPU (${Math.round(ms)} ms wall)`);
  assert.ok(ms < 10000, `critique ${Math.round(ms)} ms wall`);
  assert.ok(JSON.stringify(r).length <= 2800);
  assert.equal(r.measures.landmarks, 1, 'the tower among grass is the landmark');
});

test('layout: a bench 1 m inside an area marked open gets a verified move out; a kiosk 10 m from the path is stranded', () => {
  const e = kit();
  e.run('model_create', { name: 'slab4', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 40, d: 30, thickness: 0.6 }] });
  const sc = { ground: 'deck', seed: 1, paths: [{ name: 'walk', points: [[-19, 0], [19, 0]], width: 3 }], open: [[[-6, 3], [6, 3], [6, 11], [-6, 11]]] };
  e.run('model_create', { name: 'openbench', ...SM, overwrite: true, scene: sc, parts: [{ type: 'model', model: 'slab4', name: 'deck' }, { type: 'model', model: 'se_bench', name: 'b', at: [0, 0, 4] }, { type: 'model', model: 'se_info', name: 'kiosk', at: [-12, 0, -11] }] });
  const r = critique(e, 'openbench');
  const f = r.has('layout', /area marked open/);
  assert.ok(f && f.fix, r.all.map((x) => `${x.message} ${x.note ?? ''}`).join('; '));
  assert.ok(r.has('layout', /stand over 6 m from every path/), r.all.map((x) => x.message).join('; '));
  apply(e, 'openbench', f.fix);
  assert.ok(!critique(e, 'openbench').has('layout', /area marked open/));
  // the passing place: the plaza keeps its open areas clear, and its use objects near the paths
  const ok = critique(e, 'e1_plaza');
  assert.ok(!ok.has('layout', /area marked open/) && !ok.all.some((x) => /stand over 6 m/.test(x.message) && x.severity !== 'info'));
});

test('layout: a bench at the foot of a stair blocks its landing; a bench away from it does not', () => {
  const e = kit();
  e.run('model_create', { name: 'mlg', ...SM, overwrite: true, class: 'structure', parts: [
    { type: 'platform', name: 'low', shape: 'rounded_rect', w: 40, d: 30, thickness: 0.8, depth: 4, railing: 'outer' },
    { type: 'platform', name: 'upper', shape: 'rounded_rect', w: 16, d: 10, at: [8, 3.2, -6], under: 'pylons', depth: 2.6, railing: 'outer', gaps: [[260, 280]] },
    { type: 'stair_path', name: 'stair', path: [[8, 0, 6], [8, 3.2, -1]] }] });
  const mk = (name, parts) => e.run('model_create', { name, ...SM, overwrite: true, scene: { ground: 'mlg', seed: 1 }, parts: [{ type: 'model', model: 'mlg', name: 'mlg' }, ...parts] });
  mk('stairfoot', [{ type: 'model', model: 'se_bench', name: 'b', at: [8, 0, 7.2] }]);
  const bad = critique(e, 'stairfoot');
  assert.ok(bad.has('layout', /blocks the landing/), bad.all.map((x) => x.message).join('; '));
  mk('stairclear', [{ type: 'model', model: 'se_bench', name: 'b', at: [-8, 0, 8] }]);
  assert.ok(!critique(e, 'stairclear').has('layout', /blocks the landing/));
});

test('circulation: a bench on a separate platform off the deck is not reachable', () => {
  const e = kit();
  e.run('model_create', { name: 'isle', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 8, d: 8, thickness: 0.6 }] });
  place(e, 'island', [{ type: 'model', model: 'isle', name: 'isle', at: [44, 0, 0] }, { type: 'model', model: 'se_bench', name: 'lonely_bench', at: [44, 0, 0], on: 'isle' }]);
  const bad = critique(e, 'island');
  assert.ok(bad.has('circulation', /not reachable|cut off/), bad.all.map((x) => x.message).join('; '));
});

test('hierarchy: at dusk one lamp in a corner leaves dark corners; the plaza has its lights', () => {
  const e = kit();
  e.run('model_create', { name: 'slab5', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 40, d: 30, thickness: 0.6 }] });
  e.run('model_create', { name: 'dusk', ...SM, overwrite: true, scene: { ground: 'deck', seed: 1, environment: 'pink_dusk' }, parts: [{ type: 'model', model: 'slab5', name: 'deck' }, { type: 'model', model: 'se_lamp', name: 'lamp', at: [-17, 0, -12] }] });
  const bad = critique(e, 'dusk');
  const f = bad.has('hierarchy', /more than 12 m from any/);
  assert.ok(f && f.severity === 'warning', bad.all.map((x) => x.message).join('; '));
  assert.ok(!critique(e, 'e1_plaza').has('hierarchy', /no light sources/));
});

test('palette: with a project style, an off-palette deck is flagged; the same deck in the project roles is not', () => {
  const e = new Engine({ home: tmp() });
  e.run('project_create', { name: 'kit', style: 'clean_frontier' });
  const P = { style: 'smooth', project: 'kit' };
  e.run('model_create', { name: 'loudslab', ...P, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 30, d: 24, thickness: 0.6, color: '#7a2fd0' }] });
  e.run('model_create', { name: 'calmslab', ...P, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 30, d: 24, thickness: 0.6 }] });
  const mk = (name, deck) => e.run('model_create', { name, ...P, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: deck, name: 'deck' }] });
  mk('loudplace', 'loudslab'); mk('calmplace', 'calmslab');
  const bad = critique(e, 'loudplace'), ok = critique(e, 'calmplace');
  assert.ok(bad.has('palette', /off the project palette/), bad.all.map((x) => x.message).join('; '));
  assert.ok(!ok.has('palette', /off the project palette/), ok.all.map((x) => x.message).join('; '));
});

test('cache: changing a placed model (not the scene) gives a fresh critique', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'pad', ...SM, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 30, d: 24, thickness: 0.6 }] });
  e.run('model_create', { name: 'box', ...SM, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
  e.run('model_create', { name: 'boxes', ...SM, scene: { ground: 'deck', seed: 1 }, parts: [{ type: 'model', model: 'pad', name: 'deck' }, { type: 'scatter', name: 'b', model: 'box', count: 60, seed: 2 }] });
  const a = e.run('asset_critique', { name: 'boxes' });
  assert.deepEqual(e.run('asset_critique', { name: 'boxes' }), a, 'cached');
  e.run('model_update', { name: 'box', set: { 0: { w: 1.6, h: 1.6, d: 1.6 } } });
  const b = e.run('asset_critique', { name: 'boxes' });
  assert.notDeepEqual(b.measures, a.measures, 'the bigger boxes change the measures');
});

test('intent: a street needs no landmark; the same place without intent is asked for one', () => {
  const e = kit();
  e.run('model_create', { name: 'slab6', ...SM, overwrite: true, class: 'structure', parts: [{ type: 'platform', shape: 'rounded_rect', w: 40, d: 12, thickness: 0.6 }] });
  const parts = [{ type: 'model', model: 'slab6', name: 'deck' }, { type: 'model', model: 'se_lamp', name: 'lamps', repeat: { along: { path: 'walk', spacing: 8, side: 'both', offset: 2 } } }];
  const sc = { ground: 'deck', seed: 1, paths: [{ name: 'walk', points: [[-19, 0], [19, 0]], width: 3 }] };
  e.run('model_create', { name: 'st_plain', ...SM, overwrite: true, scene: sc, parts });
  e.run('model_create', { name: 'st_street', ...SM, overwrite: true, scene: { ...sc, intent: 'street' }, parts });
  const plain = critique(e, 'st_plain').has('hierarchy', /no landmark/), street = critique(e, 'st_street').has('hierarchy', /no landmark/);
  assert.ok(plain && plain.severity === 'warning', JSON.stringify(plain));
  assert.ok(!street || street.severity === 'info', JSON.stringify(street));
  assert.throws(() => e.run('model_create', { name: 'st_bad', ...SM, overwrite: true, scene: { ...sc, intent: 'castle' }, parts }), /scene.intent must be one of/);
});

test('plan: a finding with at_m sits in the map cell its at_m names (origin_m, cell_m); a 1 m path still shows', () => {
  const e = kit();
  place(e, 'deadend2', [{ type: 'model', model: 'se_bench', name: 'b', at: [16, 0, -8] }], { paths: [{ name: 'spur', points: [[0, 21], [0, 15]], width: 1 }] });
  const { r, all } = critique(e, 'deadend2');
  const pl = r.plan || e.run('asset_critique', { name: 'deadend2', offset: r.findings.length }).plan;
  const hits = all.filter((f) => f.at_m && f.n <= 9).map((f) => {
    const col = Math.floor((f.at_m[0] - pl.origin_m[0]) / pl.cell_m[0]), row = Math.floor((f.at_m[1] - pl.origin_m[1]) / pl.cell_m[1]);
    return (pl.rows[row] || '')[col] === String(f.n);
  });
  assert.ok(hits.length && hits.some(Boolean), JSON.stringify({ pl, at: all.map((f) => [f.n, f.at_m]) }));
  assert.ok(pl.rows.some((row) => row.includes('=')), pl.rows.join('\n'));
});
