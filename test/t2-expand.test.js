// T2 C: drawing richness. blueprint expand proposes detail paths from general recipes (D6), sculpt masses from the
// view outlines (H5). Deterministic with a seed. Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandProposals, acceptProposals, proposeMasses, RECIPES } from '../src/model/bpexpand.js';
import { validate, normBlueprint, layerParts } from '../src/model/blueprint.js';
import { build_hull } from '../src/model/buildhull.js';
import { Engine } from '../src/engine.js';

const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const SLAB = { units: 'm', views: { side: { paths: [{ id: 'body', pts: [[0, 0], [0.6, 0], [0.62, 0.12], [0.1, 0.16], [0, 0.1]], depth: 0.05 }, { id: 'grip', pts: rect(0.05, -0.15, 0.13, 0), depth: 0.04 }] } } };
const tex = (ref) => ({ key: `t:${String(ref)}`, name: String(ref), width: 1, height: 1, data: Uint8ClampedArray.from([200, 200, 200, 255]) });

test('D6: expand proposes every recipe on a sparse slab drawing, deterministic per seed, and the result validates and builds', () => {
  const a = expandProposals(SLAB, { seed: 3 }), b = expandProposals(SLAB, { seed: 3 }), c = expandProposals(SLAB, { seed: 4 });
  assert.deepEqual(a, b, 'same seed, same proposals');
  assert.notDeepEqual(a.proposals, c.proposals, 'another seed, another layout');
  for (const r of RECIPES) assert.ok(a.counts[r] > 0, `${r}: ${JSON.stringify(a.counts)}`);
  assert.deepEqual(a.hosts, ['side:body', 'side:grip']);
  const total = a.proposals.length;
  assert.ok(total >= 30, `a 2-path drawing gets ${total} proposed shapes`);
  // slab hosts: proposals sit on the host's face; everything validates and builds (grooves cut, stamps expand)
  assert.ok(a.proposals.every(({ path }) => path.on === 'body' || path.on === 'grip'));
  const bp = acceptProposals(SLAB, a.proposals), v = validate(bp);
  assert.ok(v.ok, v.problems.join('; '));
  const { parts, counts } = layerParts(normBlueprint(bp), 'side');
  assert.ok(counts.groove > 0 && parts.some((p) => p.boolean === 'subtract' && /seam/.test(p.tag)));
  assert.ok(parts.length > total * 0.8, `${parts.length} parts`);
  // density and recipe choice; bad input says the fix
  assert.ok(expandProposals(SLAB, { seed: 3, density: 2 }).proposals.length > total);
  assert.deepEqual(Object.keys(expandProposals(SLAB, { recipes: ['vents'] }).counts), ['vents']);
  assert.throws(() => expandProposals(SLAB, { recipes: ['spikes'] }), /recipes must be a list of panel_lines/);
});

const HULL = { units: 'm', views: {
  top: { paths: [{ id: 'body', pts: [[-3, -1.2], [2.5, -0.6], [3.2, 0], [2.5, 0.6], [-3, 1.2]] }] },
  side: { paths: [{ id: 'body', pts: [[-3, 0], [3.2, 0.2], [1, 0.9], [-3, 1.1]] }] },
} };
test('D6: on a hull (drawn in two views) the proposals face the viewer and build_hull places them', () => {
  const r = expandProposals(HULL, { seed: 1, recipes: ['panel_lines', 'hatches', 'greebles'] });
  assert.ok(r.proposals.every(({ path }) => Array.isArray(path.depth) && path.depth[0] === 0));
  assert.ok(r.proposals.filter(({ view }) => view === 'side').every(({ path }) => path.mirror === true));
  const m = build_hull({ blueprint: acceptProposals(HULL, r.proposals), path: 'body', layers: { step: 0.15 } }, { tex, getModel: () => null });
  const [, placed, tried] = m.notes.join(' ').match(/layers: (\d+) of (\d+) paths placed/).map(Number);
  assert.ok(placed >= tried * 0.8, `${placed} of ${tried}`);
});

test('H5: masses are proposed from one outline per view (split at the necks, matched along the length)', () => {
  // top: a body with a pod joined by a thin neck; side: one outline over both
  const BP = { units: 'm', views: {
    top: { paths: [{ id: 'all', pts: [[-3, -0.8], [1, -0.8], [1, -0.1], [1.4, -0.1], [1.4, -0.4], [3, -0.4], [3, 0.4], [1.4, 0.4], [1.4, 0.1], [1, 0.1], [1, 0.8], [-3, 0.8]] }] },
    side: { paths: [{ id: 'all', pts: [[-3, 0], [3, 0], [3, 0.5], [1, 0.5], [1, 1], [-3, 1]] }] },
  } };
  const ms = proposeMasses(BP, { px: 200 });
  assert.equal(ms.length, 2, JSON.stringify(ms.map((m) => m.id)));
  const zs = ms.map((m) => [Math.min(...m.top.pts.map((q) => q[0])), Math.max(...m.top.pts.map((q) => q[0]))]).sort((a, b) => a[0] - b[0]);
  assert.ok(zs[0][0] < -2.9 && zs[0][1] < 1.45 && zs[1][0] > 1.0 && zs[1][1] > 2.9, JSON.stringify(zs)); // the neck joins one of them
  const hi = ms.map((m) => Math.max(...m.side.pts.map((q) => q[1])));
  assert.ok(hi.some((h) => Math.abs(h - 1) < 0.05) && hi.some((h) => Math.abs(h - 0.5) < 0.05), `side heights ${hi}`);
  const bp = { units: 'm', views: { top: { paths: ms.map((m) => ({ id: m.id, ...m.top })) }, side: { paths: ms.map((m) => ({ id: m.id, ...m.side })) } } };
  const vb = validate(bp);
  assert.ok(vb.ok, vb.problems.join('; '));
  const mesh = build_hull({ blueprint: bp, path: ms.map((m) => m.id) }, { tex, getModel: () => null });
  assert.ok(mesh.triangles > 20);
  assert.throws(() => proposeMasses({ units: 'm', views: { side: BP.views.side } }), /needs an add path in the top and the side view/);
});

test('blueprint {expand}: proposals come back drawn on the sheet; accept stores them', () => {
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-t2x-')) });
  e.run('model_blueprint', { name: 's', blueprint: SLAB, sheet: false });
  const p = e.run('model_blueprint', { name: 's', expand: { seed: 2 } });
  assert.equal(p.stored, false);
  assert.ok(p.image && p.expand.proposed.panel_lines > 0);
  assert.match(p.next, /accept:true/);
  const s = e.run('model_blueprint', { name: 's', expand: { seed: 2, accept: ['panel_lines', 'vents'] }, sheet: false });
  assert.equal(s.stored, true);
  assert.ok(s.expand.accepted > 0);
});
