// E8 fix round: the place critique ranks places the way a designer's eye does, and its printed fixes make mediocre
// places better. Fixtures: the E8 evidence places (E1 plaza, market street, landing platform, E2 bare decks, E4
// garden, three bad places) and the reviewer's eight (docs/plans/evidence/E8/defs/review_places.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SE = path.join(REPO, 'docs/plans/spikes/SE/defs'), E1 = path.join(REPO, 'docs/plans/evidence/E1/defs'), E2 = path.join(REPO, 'docs/plans/evidence/E2/defs'), E8 = path.join(REPO, 'docs/plans/evidence/E8/defs');
const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const run = (e, a) => { const { action, ...rest } = a; return e.run(`model_${action}`, rest); };
const merge = (fixes) => { const u = {}; for (const f of fixes) { if (f.set) u.set = { ...(u.set || {}), ...f.set }; if (f.add) u.add = [...(u.add || []), ...f.add]; if (f.remove) u.remove = [...(u.remove || []), ...f.remove]; } return u; };
const checkRounds = (e, name) => { for (let r = 0; r < 5; r++) { const c = e.run('model_check', { name }); const fx = c.issues.filter((x) => x.fix).map((x) => x.fix); if (c.pass || !fx.length) return; e.run('model_update', { name, ...merge(fx) }); } };

/**
 * The eye ranking, in tiers (1 = best). Source: the E8 fix-round author looked at every place's three.js "noon"
 * sheet (eye shots and aerial) before reading the new scores: the reviewer's renders in their out/ folder and the E8
 * evidence sheets. T1 composed and dressed; T2 dressed with one weakness; T3 sparse or repetitive; T4 bare
 * architecture, barren or cluttered; T5 bare decks. r_meh_a was a close call between T2 and T3 (pleasant trees and
 * lamps, no seating, no landmark) and sits in T3, as the reviewer named it mediocre.
 * Rule: a designer clearly separates tiers two apart, so every place scores above every place two tiers below.
 */
const TIERS = {
  e1_plaza: 1, r_good: 1,
  garden: 2, ms_scene: 2, r_sym: 2,
  lp_scene: 3, r_multi: 3, r_meh_a: 3,
  ring_plaza_place: 4, tower_terrace_place: 4, garden_plaza_place: 4, r_meh_b: 4, r_clutter: 4, bad_clutter: 4, bad_lamp_grid: 4,
  r_corner: 5, bad_empty: 5, r_bare: 5,
};

let E = null;
function places() {
  if (E) return E;
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e8o-')) });
  for (const d of ['platform', 'canopy', 'shelter', 'tower', 'terrace', 'flower', 'tree_blossom', 'tree_cypress', 'tree_round', 'bench', 'lamp', 'info', 'sign', 'glowrock', 'landing', 'farplat', 'ship', 'ship_livery']) run(e, rd(path.join(SE, `${d}.json`)));
  run(e, rd(path.join(E1, 'planter_bed.json')));
  for (const d of ['ms_street', 'ms_stall', 'ms_planter', 'ms_shrub', 'ms_lamp', 'ms_crate']) run(e, rd(path.join(E1, 'market', `${d}.json`)));
  for (const d of ['lp_deck', 'lp_booth', 'lp_light', 'lp_rail', 'lp_ship', 'lp_crate']) run(e, rd(path.join(E1, 'landing', `${d}.json`)));
  for (const d of ['ring_plaza', 'tower_terrace', 'sonnet_garden_plaza']) run(e, rd(path.join(E2, `${d}.json`)));
  const DOC = fs.readFileSync(path.join(REPO, 'src/docs.js'), 'utf8');
  for (const c of DOC.slice(DOC.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 5).map((l) => JSON.parse(l.trim()))) run(e, c);
  for (const c of rd(path.join(E8, 'kit.json'))) run(e, c);
  run(e, rd(path.join(E1, 'scene.json'))); checkRounds(e, 'e1_plaza');
  run(e, rd(path.join(E1, 'market', 'scene.json'))); checkRounds(e, 'ms_scene');
  run(e, rd(path.join(E1, 'landing', 'scene.json'))); checkRounds(e, 'lp_scene');
  for (const c of rd(path.join(E8, 'e2_places.json'))) run(e, c);
  for (const b of ['bad_empty', 'bad_clutter', 'bad_lamp_grid']) run(e, rd(path.join(E8, `${b}.json`)));
  for (const c of rd(path.join(E8, 'review_places.json'))) run(e, c);
  return (E = e);
}
const critique = (e, name) => { const r = e.run('asset_critique', { name }); const all = [...r.findings]; for (let p = r; p.more;) { p = e.run('asset_critique', { name, offset: all.length }); all.push(...p.findings); } return { r, all }; };

test('ordering: every place scores above every place two eye tiers below; bare decks below the dressed street and landing', () => {
  const e = places();
  const score = Object.fromEntries(Object.keys(TIERS).map((n) => [n, critique(e, n).r.score]));
  const bad = [];
  for (const [a, ta] of Object.entries(TIERS)) for (const [b, tb] of Object.entries(TIERS)) if (tb >= ta + 2 && score[a] <= score[b]) bad.push(`${a} (T${ta}, ${score[a]}) <= ${b} (T${tb}, ${score[b]})`);
  assert.deepEqual(bad, [], JSON.stringify(score));
  for (const bare of ['ring_plaza_place', 'tower_terrace_place', 'garden_plaza_place']) for (const dressed of ['ms_scene', 'lp_scene']) assert.ok(score[bare] < score[dressed], `${bare} ${score[bare]} < ${dressed} ${score[dressed]}`);
  // a bare deck with one tower never scores like a composed plaza, not even after its check fixes
  checkRounds(e, 'r_meh_b');
  const mb = critique(e, 'r_meh_b').r.score;
  const mbr = critique(e, 'r_meh_b').r;
  assert.ok(mb <= score.r_good - 10 && mbr.verdict !== 'pass', `r_meh_b ${mb} (${mbr.verdict}) vs r_good ${score.r_good}`);
  // and the bare deck is called what it is
  assert.ok(critique(e, 'r_bare').all.some((f) => /bare test deck|nothing at human scale/.test(f.message)));
});

test('the printed fixes make the mediocre places better: verified additions, the score rises round by round, no oscillation', () => {
  const e = places();
  for (const name of ['r_meh_a', 'r_meh_b', 'r_corner']) {
    const scores = [];
    let added = 0;
    for (let round = 0; round < 4; round++) {
      const { r, all } = critique(e, name);
      scores.push(r.score);
      const hard = all.find((f) => f.check === 'check');
      if (/^fix the hard issues first/.test(r.next)) { checkRounds(e, name); continue; }
      // a hand-edit hard issue never blocks the loop: next moves on to the verified fixes
      if (hard && hard.severity === 'error' && /hand edit/.test(hard.message)) assert.match(r.next, /needs a hand edit/);
      const fx = all.filter((f) => f.fix).map((f) => f.fix);
      if (!fx.length) break;
      added += fx.reduce((t, f) => t + (f.add || []).length, 0);
      e.run('model_update', { name, ...merge(fx) });
    }
    scores.push(critique(e, name).r.score);
    assert.ok(added > 0, `${name}: constructive edits printed (${JSON.stringify(scores)})`);
    assert.ok(scores[scores.length - 1] >= scores[0] + 8, `${name}: ${JSON.stringify(scores)}`);
    for (let i = 1; i < scores.length; i++) assert.ok(scores[i] >= scores[i - 1], `${name}: no oscillation ${JSON.stringify(scores)}`);
  }
});
