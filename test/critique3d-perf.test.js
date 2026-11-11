// art_asset critique at scale (third review, H3): one deadline covers the build, every setup pass,
// the checks, the fix search and the verification; the reply has a hard size cap in every mode; alike
// issues are grouped; next pages with offset (never "full:true"). The reviewer's perf3 / perf4 models:
// 20, 300 and 64 cylinders, ~10k, ~150k and ~1M triangles.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { CHAR_CAP, FULL_CHAR_CAP } from '../src/asset/critique/index.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-crit3d-perf-')) });
const cy = (i, at, segments) => ({ type: 'cylinder', name: `c${i}`, r: 3, h: 10, segments, at, color: '#888888' });
const MODELS = {
  '10k': () => Array.from({ length: 20 }, (_, i) => cy(i, [(i % 5) * 5, Math.floor(i / 5) * 9, 0], 125)),
  '150k': () => Array.from({ length: 300 }, (_, i) => cy(i, [(i % 20) * 5, Math.floor(i / 20) * 9, (i % 7) * 2], 125)),
  '1m': () => Array.from({ length: 64 }, (_, i) => cy(i, [(i % 8) * 5, Math.floor(i / 8) * 9, 0], 4000)),
};
/** What a call may take beyond build + budget: the reply itself (grouping, the cap) and timer grain. */
const SLACK_MS = 700;

test('scale: wall time <= build + budget + slack at 10k / 150k / 1M triangles; the reply fits its cap in every mode', (t) => {
  const e = engine();
  const rows = [];
  for (const [size, parts] of Object.entries(MODELS)) {
    e.run('model_create', { name: size, parts: parts(), unwrap: false });
    for (const a of [{ budget_ms: 300 }, { budget_ms: 4000 }, { budget_ms: 4000, full: true }, { budget_ms: 300, max_triangles: 2000000 }, { budget_ms: 4000, max_triangles: 2000000 }]) {
      const t0 = performance.now();
      const r = e.run('asset_critique', { name: size, style: 'smooth', ...a });
      const wall = performance.now() - t0, chars = JSON.stringify(r).length, build = r.metrics.model.build_ms;
      const cap = a.full ? FULL_CHAR_CAP : CHAR_CAP;
      rows.push(`${size} ${JSON.stringify(a)}: ${r.metrics.model.triangles} tris, wall ${Math.round(wall)} ms (build ${build}), ${chars} chars, ${r.verdict} ${r.score ?? `p${r.partial_score}`}, ${r.issues.length} lines (${r.issues.reduce((s, x) => s + 1 + (x.similar?.count || 0), 0)} issues)`);
      assert.ok(wall <= build + a.budget_ms + SLACK_MS, `${size} ${JSON.stringify(a)}: ${Math.round(wall)} ms > build ${build} + budget ${a.budget_ms} + ${SLACK_MS}`);
      assert.ok(chars <= cap, `${size} ${JSON.stringify(a)}: ${chars} chars > ${cap}`);
      assert.doesNotMatch(r.next, /full:true/, 'next pages with offset, never full:true');
    }
  }
  t.diagnostic(rows.join('\n'));
});

test('scale: the default budget (8000 ms) is a real limit: ~150k and ~1M triangles finish within about 10% of it, build included (review 6 L4)', (t) => {
  const e = engine();
  const rows = [];
  for (const size of ['150k', '1m']) {
    e.run('model_create', { name: size, parts: MODELS[size](), unwrap: false });
    for (const a of [{}, { max_triangles: 2000000 }]) {
      const t0 = performance.now();
      const r = e.run('asset_critique', { name: size, style: 'smooth', ...a });
      const wall = performance.now() - t0;
      rows.push(`${size} ${JSON.stringify(a)}: wall ${Math.round(wall)} ms (build ${r.metrics.model.build_ms}), ${r.verdict}`);
      // (the build itself cannot stop half way: a build longer than the budget is the floor)
      const lim = Math.max(8000, r.metrics.model.build_ms) * 1.1;
      assert.ok(wall <= lim, `${size} ${JSON.stringify(a)}: ${Math.round(wall)} ms > ${Math.round(lim)}`);
    }
  }
  t.diagnostic(rows.join('\n'));
});

test('scale: the deadline covers the fix search (review 4 #2): a 5000-copy array on a ground, floating-only 2000 / 5000', (t) => {
  const e = engine();
  const arr = (n) => [{ type: 'box', name: 'ground', w: 2000, h: 2, d: 2000, at: [0, -2, 0], color: '#556644' }, { type: 'box', name: 'arr', w: 6, h: 6, d: 6, at: [-900, 0.5, 0], color: '#888888', array: { count: n, step: [0.36, 0, 0] } }];
  const rows = [];
  for (const [n, a] of [[5000, {}], [2000, { checks: ['floating'] }], [5000, { checks: ['floating'] }]]) {
    e.run('model_create', { name: `a${n}`, parts: arr(n), unwrap: false, overwrite: true });
    const t0 = performance.now();
    const r = e.run('asset_critique', { name: `a${n}`, style: 'smooth', budget_ms: 4000, ...a });
    const wall = performance.now() - t0, build = r.metrics.model.build_ms;
    rows.push(`${n} ${JSON.stringify(a)}: wall ${Math.round(wall)} ms (build ${build}), ${r.verdict}, ${r.issues.map((x) => `${x.id}:${x.fix_kind}`).join(' ')}`);
    assert.ok(wall <= build + 4000 + SLACK_MS, `${n} ${JSON.stringify(a)}: ${Math.round(wall)} ms > build ${build} + 4000 + ${SLACK_MS}`);
    // what ran out of time is still reported, its fix marked (in words), and next says to raise the budget
    for (const x of r.issues) {
      assert.ok(['command', 'advice', 'unverified', 'not_examined'].includes(x.fix_kind), x.fix_kind);
      if (x.fix_kind !== 'command') assert.doesNotMatch(x.fix, /art_model (update|remesh) \{/);
    }
    if (r.issues.some((x) => x.fix_kind === 'unverified' || x.fix_kind === 'not_examined')) assert.match(r.next, /budget_ms/);
  }
  t.diagnostic(rows.join('\n'));
});

test('scale: 300 alike cylinders are grouped ("x37 similar") and paged with offset / part', () => {
  const e = engine();
  e.run('model_create', { name: 'p', parts: MODELS['150k'](), unwrap: false });
  const r = e.run('asset_critique', { name: 'p', style: 'smooth', budget_ms: 30000, checks: ['sharp_edges', 'floating'] });
  const g = r.issues.find((x) => x.similar);
  assert.ok(g && g.similar.count > 10, JSON.stringify(r.issues.map((x) => [x.id, x.part, x.similar?.count])));
  assert.match(g.message, /^x\d+ similar \(/);
  assert.ok(g.similar.parts.length <= 12);
  // paging: the next page starts where this one ended; part: one part's issues only
  const p2 = e.run('asset_critique', { name: 'p', style: 'smooth', budget_ms: 30000, checks: ['sharp_edges', 'floating'], offset: 1 });
  assert.equal(p2.offset, 1);
  const one = e.run('asset_critique', { name: 'p', style: 'smooth', budget_ms: 30000, checks: ['sharp_edges'], part: 'c7' });
  assert.ok(one.issues.every((x) => [].concat(x.part ?? x.parts).includes('c7')), JSON.stringify(one.issues.map((x) => x.part ?? x.parts)));
});
