// V3d: blueprint review (2D design check), from_image inner edges and mass splitting, views form curvature.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { reviewBlueprint } from '../src/model/bpreview.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-v3d-'));
const MASS = { top: [[-4, -1], [4, -0.5], [4, 0.5], [-4, 1]], side: [[-4, 0], [4, 0.2], [4, 0.8], [-4, 1.2]] };

test('blueprint review: empty views, plain outline, bare regions, boxy share, symmetry, masses without detail', () => {
  const bare = reviewBlueprint({ units: 'm', views: { top: { paths: [{ id: 'hull', pts: MASS.top }] }, side: { paths: [{ id: 'hull', pts: MASS.side }] } } });
  const h = bare.hints.join(' | ');
  assert.match(h, /the front view is empty/);
  assert.match(h, /outline of hull is plain/);
  assert.match(h, /mass hull has no detail paths in any view/);
  assert.equal(bare.views.side.masses, 1);
  // boxy, one-sided detail on the top view
  const rects = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, pts: [[-3.5 + i * 0.9, 0.1], [-2.9 + i * 0.9, 0.1], [-2.9 + i * 0.9, 0.4], [-3.5 + i * 0.9, 0.4]], depth: [0, 2] }));
  const r = reviewBlueprint({ units: 'm', views: { top: { paths: [{ id: 'hull', pts: MASS.top }, ...rects] }, side: { paths: [{ id: 'hull', pts: MASS.side }] } } });
  assert.equal(r.views.top.detail, 8);
  assert.ok(r.boxy_pct >= 90, JSON.stringify(r));
  assert.ok(r.symmetry_pct < 60);
  assert.match(r.hints.join(' | '), /rectangles/);
  assert.match(r.hints.join(' | '), /symmetric/);
  assert.match(r.hints.join(' | '), /top view: \d+ % of hull is bare; z [-\d.]+\.\.[-\d.]+, x [-\d.]+\.\.[-\d.]+ has nothing/);
  // through the blueprint action
  const e = new Engine({ home: tmp() });
  const out = e.run('model_blueprint', { name: 'rv', blueprint: { units: 'm', views: { top: { paths: [{ id: 'hull', pts: MASS.top, depth: [0, 1.2] }] }, side: { paths: [{ id: 'hull', pts: MASS.side, depth: [-1, 1] }] } } }, sheet: false, review: true });
  assert.ok(out.review && Array.isArray(out.review.hints));
  assert.ok(e.run('model_blueprint', { name: 'rv', review: true }).review.views.side);
});

test('form views: any path (blended into the first), crown curves the top across the view; normal noise in the notes', async () => {
  const { build_hull } = await import('../src/model/buildhull.js');
  const { skinCaster } = await import('../src/model/skindetail.js');
  const tex = (ref) => ({ key: String(ref), name: String(ref), width: 1, height: 1, data: Uint8ClampedArray.from([1, 1, 1, 255]) });
  const ctx = { tex, getModel: () => null };
  const BP = { units: 'm', views: {
    top: { paths: [{ id: 'hull', pts: MASS.top }, { id: 'pod', pts: [[-3, 1.4], [1, 1.4], [1, 2.2], [-3, 2.2]] }] },
    side: { paths: [{ id: 'hull', pts: MASS.side }, { id: 'pod', pts: [[-3, 0.2], [1, 0.3], [1, 0.8], [-3, 0.8]] }] },
  } };
  const part = (crown) => ({ blueprint: BP, path: ['hull', { id: 'pod', form: 'views', blend: 0.2, crown }], form: 'views', mode: 'smooth', voxel: 0.08 * 32, crown });
  const flat = build_hull(part(0), ctx), round = build_hull(part(0.8), ctx);
  const y = (m, x) => { const h = skinCaster(m, 'top', 32)([0, 3], -1)([0, x]); return h ? h.q[1] / 32 : null; };
  // flat: the top is level across x; crown: lower near the side than in the middle
  assert.ok(Math.abs(y(flat, 0) - y(flat, 0.6)) < 0.03, `${y(flat, 0)} ${y(flat, 0.6)}`);
  assert.ok(y(round, 0) - y(round, 0.6) > 0.05, `${y(round, 0)} ${y(round, 0.6)}`);
  assert.ok(y(round, 1.8) !== null, 'the pod (a second views mass) is built');
  assert.match(round.notes.join(' '), /normal noise [\d.]+ deg/);
  assert.throws(() => build_hull(part(2), ctx), /crown must be 0..1/);
});