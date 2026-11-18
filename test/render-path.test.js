// art_model render path: the packed posed mesh (typed arrays, no per-node copy) and the reused
// render buffers give the same groups, values and pixels as the Mesh path and the reference
// rasterizer (test/fixtures/raster3d-ref.js = src/raster3d.js before the render-path rewrite).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { rigInfo, posedWorld, angleMatrix } from '../src/modelrig.js';
import { moodOpts } from '../src/modelkit.js';
import { makeCamera, renderCamera, renderScratch, renderViews } from '../src/raster3d.js';
import * as ref from './fixtures/raster3d-ref.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-render-path-'));
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const groupsOf = (mesh) => [...mesh.groups.values()].filter((g) => g.idx.length);

function lab() {
  const e = new Engine({ home: tmp() });
  e.run('create', { name: 'tm', width: 16 });
  e.run('draw', { canvas: 'tm', commands: [{ op: 'cells', colors: ['#555560', '#777780', '#9999a0'], gap_color: '#30303a', size: 4 }] });
  e.run('create', { name: 'tc', width: 8, height: 8 });
  e.run('draw', { canvas: 'tc', commands: [{ op: 'rect', x: 0, y: 0, w: 3, h: 8, color: '#c33' }, { op: 'rect', x: 3, y: 5, w: 5, h: 3, color: '#33c' }] });
  const parts = [
    { type: 'box', name: 'base', w: 24, h: 6, d: 24, texture: 'tm', material: 'bare_metal', bump: { strength: 1, auto: 'luminance' } },
    { type: 'box', name: 'arm', parent: 'base', w: 6, h: 14, d: 6, at: [-6, 10, -6], pivot: [0, -7, 0], texture: 'tc', material: { preset: 'painted_metal', clearcoat: 1 } },
    { type: 'cylinder', name: 'hand', parent: 'arm', r: 3, h: 8, segments: 7, at: [-6, 20, -6], pivot: [0, -4, 0], texture: 'tc', mirror: 'x' },
    { type: 'box', name: 'pane', parent: 'base', w: 10, h: 10, d: 2, at: [9, 12, 9], texture: 'tc', opacity: 0.5 },
    { type: 'holo', w: 12, h: 8, at: [0, 16, -8], color: '#40ffb0' },
    { type: 'sign', text: 'AB', h: 6, at: [0, 8, 11] },
    { type: 'light', color: '#ff8040', intensity: 2, range: 64, at: [0, 20, 10], bulb: true },
  ];
  const def = { name: 'lab', parts };
  const built = buildModel(def, { tex: texResolver(e), getModel: () => null });
  return { def, built, info: rigInfo(def, built, true) };
}

function poses(info, r, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const m = new Map();
    for (const node of info.nodes) {
      if (node.root || r() < 0.3) continue;
      // a negative scale now and then: mirrored transform (winding swap, normal sign)
      const s = r() < 0.25 ? [-1, 1, 1] : [1, 1 + r() * 0.5, 1];
      m.set(node.name, { rot: [r() * 90 - 45, r() * 90 - 45, r() * 90 - 45], at: [r() * 4 - 2, r() * 4 - 2, 0], scale: s });
    }
    const ang = { yaw: Math.round(r() * 80 - 40), pitch: Math.round(r() * 20 - 10), roll: 0 };
    out.push({ pose: m, pre: i % 3 ? angleMatrix(ang, [0, 4, 0]) : null });
  }
  return out;
}

const same = (a, b, what) => {
  assert.equal(a.length, b.length, `${what}: length`);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) assert.fail(`${what}[${i}]: ${a[i]} != ${b[i]}`);
};

test('packed posed mesh equals the Mesh path: groups, order, values, triangles, bounds', () => {
  const { info } = lab();
  for (const filter of [{}, { hide: ['arm'] }, { only: ['arm'] }]) for (const { pose, pre } of poses(info, rng(7), 12)) {
    const m = posedWorld(info, pose, { pre, ...filter }).mesh;
    const p = posedWorld(info, pose, { pre, ...filter, mesh: 'packed' }).mesh;
    const bo = posedWorld(info, pose, { pre, ...filter, mesh: 'bounds' }).mesh;
    assert.deepEqual([...p.groups.keys()], [...m.groups.keys()]);
    for (const [k, g] of m.groups) {
      const q = p.groups.get(k);
      assert.equal(q.tex, g.tex);
      assert.equal(!!q.overlay, !!g.overlay);
      for (const f of ['pos', 'nrm', 'uv', 'idx']) same(q[f], g[f], `${k}.${f}`);
      if (g.overlay) { same(q.uv0, g.uv0, `${k}.uv0`); same(q.alpha, g.alpha, `${k}.alpha`); }
    }
    assert.equal(p.triangles, m.triangles);
    assert.deepEqual(p.bounds(), m.bounds());
    assert.deepEqual(bo.bounds(), m.bounds());
  }
});

test('renders through cameras with reused buffers equal the reference rasterizer, byte for byte', () => {
  const { info, built } = lab();
  const W = 72, H = 56;
  const mood = moodOpts(built.markers, { sky: true });
  const optsList = [{ bg: null }, {}, { bg: null, light: [-0.4, 0.8, 0.45], ambient: 0.3, color: [1, 0.9, 0.8] }, mood];
  const specs = ['side', 'iso', 'game', 'fp', { pos: [0, 12, 4], look: [0, 10, -40], fov: 100 }, { pos: [40, 30, 50], look: [0, 6, 0], fov: 50 }];
  const frames = poses(info, rng(11), 6);
  for (const spec of specs) for (const opts of optsList) {
    const fit = [[-16, -2, -16], [16, 30, 16]];
    const camN = makeCamera(spec, W, H, fit, {}), camR = ref.makeCamera(spec, W, H, fit, {});
    const scratch = renderScratch();
    for (const { pose, pre } of frames) {
      const mesh = posedWorld(info, pose, { pre }).mesh;
      const packed = posedWorld(info, pose, { pre, mesh: 'packed' }).mesh;
      const want = ref.renderCamera(groupsOf(mesh), camR, W, H, opts);
      const got = renderCamera(groupsOf(packed), camN, W, H, opts, scratch);
      assert.equal(got.drawn, want.drawn, `${JSON.stringify(spec)} drawn`);
      assert.ok(Buffer.from(got.data.buffer).equals(Buffer.from(want.data.buffer)), `${JSON.stringify(spec)} ${JSON.stringify(Object.keys(opts))}: pixels differ`);
    }
  }
});

test('contact-sheet views (orthographic and perspective, mood and sky) equal the reference', () => {
  const { built } = lab();
  const groups = groupsOf(built.mesh);
  for (const o of [{}, { render: moodOpts(built.markers, { sky: true }) }, { views: ['front', 'fp'], size: 64 }]) {
    const a = renderViews(groups, { size: 64, ...o }), b = ref.renderViews(groups, { size: 64, ...o });
    assert.deepEqual(a.views, b.views);
    assert.ok(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer)));
  }
});
