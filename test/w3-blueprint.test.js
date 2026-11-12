// W3 blueprint ops: blueprint (store, validate, sheet, from_image), build_layers, linework.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { runTool } from '../src/mcp.js';
import { modelDefs } from '../src/modelops.js';
import { expandPts, normBlueprint, validate, layerParts, lineParts, sheetImage, traceImage, strokeLine } from '../src/model/blueprint.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-w3bp-')) });
const tool = async (args) => { const c = await runTool('art_model', args, (op, a) => E.run(op, a)); return { text: c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), image: c.find((x) => x.type === 'image') }; };

// a small tool body: a block with a window, a handle with a hole, a grip as a group, a glowing line, a seam
const BP = {
  units: 'm',
  sockets: { muzzle: { at: [0, 0.02, 0.32] } },
  groups: { trigger: { pivot: [0, -0.02, 0.0] } },
  views: {
    side: { paths: [
      { id: 'body', pts: [[-0.1, -0.03], [0.3, -0.03], [0.32, 0.0], [0.3, 0.04], [-0.1, 0.04]], depth: 0.05, bevel: 0.004, material: 'core' },
      { id: 'cover', pts: [[0.0, 0.0], [0.26, 0.0], [0.28, 0.03], [0.0, 0.03]], depth: 0.056, bevel: 0.002, layer: 1 },
      { id: 'window', op: 'cut', pts: [[0.1, 0.008], [0.2, 0.008], [0.2, 0.022], [0.1, 0.022]], depth: [0.02, 0.05], layer: 2 },
      { id: 'grip', pts: [[-0.08, -0.03], [-0.02, -0.03], [-0.04, -0.13], { c: [-0.07, -0.13], r: 0.03, a0: 0, a1: -180, n: 6 }], depth: 0.03, round: 0.6, material: 'rubber', group: 'grip' },
      { id: 'handle', pts: [[0.05, 0.04], [0.2, 0.04], [0.2, 0.09], [0.05, 0.09]], holes: [[[0.07, 0.05], [0.18, 0.05], [0.18, 0.08], [0.07, 0.08]]], depth: 0.02, bevel: 0.002 },
      { id: 'glow', op: 'line', pts: strokeLine([[0.02, 0.015], [0.24, 0.015]], 0.003), material: 'emissive' },
      { id: 'seam', op: 'line', pts: strokeLine([[-0.09, -0.015], [-0.03, -0.015]], 0.0015) },
    ] },
  },
};

test('blueprint data: arcs expand, depth normalises, errors name the path and the fix', () => {
  const P = expandPts([[0, 0], { c: [1, 0], r: 1, a0: 180, a1: 0, n: 4 }]);
  assert.equal(P.length, 5, 'the arc start meets [0,0] once');
  const N = normBlueprint(BP);
  const body = N.views.side.find((p) => p.id === 'body');
  assert.deepEqual(body.depth, [-0.025, 0.025]);
  assert.deepEqual(N.views.side.map((p) => p.id).slice(-1), ['window'], 'build order by layer');
  assert.throws(() => normBlueprint({ views: { side: { paths: [{ id: 'Bad Id', pts: [[0, 0], [1, 0], [0, 1]], depth: 1 }] } } }), /snake_case/);
  assert.throws(() => normBlueprint({ views: { side: { paths: [{ id: 'a', pts: [[0, 0], [1, 0], [0, 1]], depth: [1, 0] }] } } }), /d0 <= d1/);
  assert.throws(() => normBlueprint({ views: { left: { paths: [] } } }), /views are side, top, front \(and back/);
  // K3 (C8): back is a view drawn from behind; it is folded into front (x mirrored) instead of being refused
  const B = normBlueprint({ views: { back: { paths: [{ id: 'plate', pts: [[0.1, 0], [0.3, 0], [0.3, 0.2]], depth: 0.02 }] } } });
  assert.ok(B.views.front && B.views.front.some((p) => p.id === 'plate'), 'the back path lands in the front view');
  assert.ok(B.views.front.find((p) => p.id === 'plate').pts.every((q) => q[0] <= 0), 'x mirrored (the drawing\'s right is the figure\'s right)');
  const v = validate({ views: { side: { paths: [{ id: 'bow', pts: [[0, 0], [1, 1], [1, 0], [0, 1]], depth: 0.1 }, { id: 'c', op: 'cut', pts: [[5, 5], [6, 5], [6, 6]], depth: 0.1 }] } } });
  assert.equal(v.ok, false);
  assert.match(v.problems.join(' '), /"bow": edges .* cross/);
  assert.match(v.problems.join(' '), /"c": a cut with nothing below it/);
  assert.equal(validate(BP).ok, true, JSON.stringify(validate(BP).problems));
  assert.deepEqual(validate(BP).counts.side, { paths: 7, add: 4, cut: 1, line: 2 });
});

test('layerParts: plates in the view plane over their depth, cuts subtract from what they overlap, groups are nodes', () => {
  const N = normBlueprint(BP);
  const { parts, counts } = layerParts(N, 'side');
  assert.deepEqual(counts, { add: 4, cut: 1, cutters: 2, line: 2 }, 'the window cuts the body and the cover');
  const cover = parts.find((p) => p.id === 'cover');
  assert.equal(cover.plane, 'zy');
  assert.equal(cover.t, 0.056);
  assert.deepEqual(cover.chamfer, { w: 0.002, h: 0.002 });
  const cutters = parts.filter((p) => p.boolean === 'subtract');
  assert.deepEqual(cutters.map((p) => p.target).sort(), ['body', 'cover']);
  assert.deepEqual(cutters[0].at, [0.035, 0, 0], 'a one-sided recess sits at its own depth');
  const grip = parts.find((p) => p.id === 'grip');
  assert.equal(grip.name, 'grip');
  assert.deepEqual(grip.pivot, undefined);
  assert.equal(grip.hard, false, 'round >= 0.35 shades smooth');
  const lp = lineParts(N, 'side', { rims: true });
  assert.ok(lp.parts.some((p) => p.tag === 'glow' && p.material?.emissive), 'glow line is emissive');
  const glow = lp.parts.filter((p) => p.tag === 'glow');
  assert.equal(glow.length, 2, 'a line on a centred part lies on both faces');
  assert.ok(Math.abs(glow[0].at[0]) > 0.028, 'on the cover face (the topmost part under it), not the body');
  assert.ok(lp.parts.some((p) => p.tag === 'body_rim'), 'rims: a seam ring inside a part rim');
});

test('art_model blueprint -> build_layers -> linework: one model, rebuilds replace only their own parts', async () => {
  const r1 = await tool({ action: 'blueprint', name: 'tool1', blueprint: BP });
  assert.match(r1.text, /"stored":true/);
  assert.ok(r1.image, 'the sheet comes back as an image');
  const r2 = await tool({ action: 'build_layers', name: 'tool1' });
  assert.match(r2.text, /"built":\{"side":\{"add":4,"cut":1,"cutters":2,"line":2\}\}/);
  await tool({ action: 'update', name: 'tool1', add: [{ type: 'box', w: 0.01, h: 0.01, d: 0.01, at: [0, 0.2, 0], id: 'hand_made' }] });
  const r3 = await tool({ action: 'linework', name: 'tool1', rims: true });
  assert.match(r3.text, /"lines":\d+/);
  await tool({ action: 'build_layers', name: 'tool1' });
  const def = modelDefs(E).get('tool1');
  assert.ok(def.parts.some((p) => p.id === 'hand_made'), 'hand-made part kept');
  assert.ok(def.parts.some((p) => String(p.id).startsWith('bp_line:')), 'linework kept over a rebuild');
  assert.equal(def.parts.filter((p) => p.id === 'bp:cover').length, 1, 'no duplicate after a rebuild');
  assert.deepEqual(def.sockets.muzzle.at, [0, 0.02, 0.32]);
  const info = await tool({ action: 'info', name: 'tool1' });
  assert.match(info.text, /grip/);
  const bad = await tool({ action: 'blueprint', name: 'tool2', blueprint: { units: 'm', views: { side: { paths: [{ id: 'x', op: 'cut', pts: [[0, 0], [1, 0], [0, 1]], depth: 0.1 }] } } } });
  assert.match(bad.text, /"stored":false/);
  assert.match(bad.text, /a cut with nothing below it/);
});

test('sheet and from_image: a traced render round-trips the silhouette', () => {
  const N = normBlueprint(BP);
  const img = sheetImage(N, 'side', { width: 400, outline: false });
  assert.ok(img.height > 100 && img.width === 400);
  const paths = traceImage(img, { width_m: 0.42 * 400 / (400 - 32) });
  assert.ok(paths.length >= 1, 'an outline traced');
  const big = paths[0];
  assert.ok(big.holes && big.holes.length >= 1, 'the handle hole is a hole');
  const w = Math.max(...big.pts.map((p) => p[0])) - Math.min(...big.pts.map((p) => p[0]));
  assert.ok(Math.abs(w - 0.42) < 0.01, `traced width ${w} m vs 0.42 m drawn`);
  assert.equal(validate({ units: 'm', views: { side: { paths } } }).ok, true);
});

test('shade per path: flat facets, smooth with a crease, auto from round; errors', () => {
  const sq = [[0, 0], [0.1, 0], [0.1, 0.05], [0, 0.05]];
  const N = normBlueprint({ units: 'm', views: { side: { paths: [
    { id: 'a', pts: sq, depth: 0.02, shade: 'flat' },
    { id: 'b', pts: sq, depth: 0.02, shade: 'smooth', crease: 30, layer: 1 },
    { id: 'c', pts: sq, depth: 0.02, round: 0.5, layer: 2 },
    { id: 'd', pts: sq, depth: 0.02, layer: 3 },
  ] } } });
  const P = Object.fromEntries(layerParts(N, 'side').parts.map((p) => [p.id, p]));
  assert.equal(P.a.normals, 'flat');
  assert.deepEqual([P.b.hard, P.b.normals, P.b.crease], [false, 'smooth', 30]);
  assert.deepEqual([P.c.hard, P.c.crease], [false, 60]);
  assert.equal(P.d.normals, undefined, 'auto on a slab keeps the model shading');
  assert.throws(() => normBlueprint({ views: { side: { paths: [{ id: 'x', pts: sq, depth: 0.02, shade: 'glossy' }] } } }), /\("x"\): shade must be "flat"/);
  assert.throws(() => normBlueprint({ views: { side: { paths: [{ id: 'x', pts: sq, depth: 0.02, crease: 400 }] } } }), /crease must be an angle/);
});
