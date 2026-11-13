// X10: short replies, patches by id, and tool bugs found in round four (neutral made-up shapes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x10-'));
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}b`, `${p}c`, `${p}d`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];
/** Reply bytes as a client reads them (the image bytes left out). */
const bytes = (r) => JSON.stringify(r, (k, v) => (k === 'image' ? undefined : v)).length;

/** A grid of n small boxes; 14 share one material that is not in the library (one warning text each). */
function manyBoxes(n) {
  const points = {}, masses = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 20) * 0.3, z = Math.floor(i / 20) * 0.3, p = `m${i}_`;
    Object.assign(points, P8(x, 0, z, x + 0.2, 0.2, z + 0.2, p));
    masses.push({ id: `box${i}`, faces: BOXF(p), ...(i < 14 ? { material: 'no_such_paint' } : {}), ...(i === 3 ? { detail: [{ rail: [`${p}d`, `${p}h`], w: 0.04, h: 0.03 }, { groove: [`${p}b`, `${p}c`], w: 0.02, d: 0.015 }] } : {}) });
  }
  return { points, masses };
}

test('X10 item 1: a 200-mass form patch reply lists the changed mass and a summary (under 4 KB); reply:"full" has it all', () => {
  const e = new Engine({ home: tmp() });
  const form = manyBoxes(200);
  const store = e.run('model_form', { name: 'grid', form });
  // a whole store of many masses: problems listed, the rest summed, identical warnings once
  assert.ok(bytes(store) < 6000, `store reply ${bytes(store)} bytes`);
  const r = e.run('model_form', { name: 'grid', patch: { points: { m5_g: [1.75, 0.3, 0.2] } } });
  const n = bytes(r);
  assert.ok(n < 4000, `patch reply ${n} bytes`);
  assert.deepEqual(r.masses.map((m) => m.mass), ['box5'], 'only the mass whose point moved is listed');
  assert.equal(r.masses_rest.count, 199);
  assert.equal(r.masses_rest.faces, 199 * 6);
  const w = r.warnings_shared.find((x) => /no_such_paint/.test(x.warning));
  assert.ok(w, JSON.stringify(r.warnings_shared));
  assert.equal(w.masses.length, 13, 'the 14 masses named once (12 ids + "+2 more")');
  assert.match(w.masses.at(-1), /\+2 more/);
  // the built detail is counted per mass, so a groove or rail is visible without a render
  assert.deepEqual(r.masses_rest.detail, { rail: 1, groove: 1 });
  const full = e.run('model_form', { name: 'grid', patch: { points: { m5_g: [1.7, 0.3, 0.2] } }, reply: 'full' });
  assert.equal(full.masses.length, 200);
  assert.ok(!full.masses_rest);
  const b3 = full.masses.find((m) => m.mass === 'box3');
  assert.deepEqual(b3.detail, { rail: 1, groove: 1 });
  assert.match(b3.surface_warnings[0], /no_such_paint/);
  // nothing in the full reply is missing from the short one except the per-mass lines it sums
  for (const k of Object.keys(full)) if (k !== 'masses') assert.ok(k in r, `short reply lacks ${k}`);
  // a small form keeps the full list on a store
  const small = e.run('model_form', { name: 'two', form: manyBoxes(2) });
  assert.equal(small.masses.length, 2);
  console.log(`X10 sizes: store ${bytes(store)} B, patch ${n} B, full patch ${bytes(full)} B`);
});

test('X10 item 2: presentation {patch} changes one light / env field; a wrong env field fails at update; scene marks patch by id', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'crate', style: 'smooth', class: 'hero_prop', unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5 }] });
  const pres = { look: 'bay', env: { exposure: 0.7, ibl: 0.5 }, set: { kind: 'hangar_floor', color: '#2a2c30' }, light: [{ name: 'key', kind: 'directional', azimuth: 30, elevation: 40, intensity: 3, color: '#ffffff', shadow: true }, { name: 'fill', kind: 'directional', azimuth: 200, elevation: 20, intensity: 0.4, color: '#b9c4d6' }] };
  e.run('model_update', { name: 'crate', presentation: pres });
  const r = e.run('model_update', { name: 'crate', presentation: { patch: { env: { exposure: 0.6 }, light: { fill: { intensity: 0.8 } } } } });
  assert.deepEqual(r.presentation_patched, ['env.exposure', 'light']);
  const st = e.run('model_info', { name: 'crate' }).options.presentation;
  assert.equal(st.env.exposure, 0.6);
  assert.equal(st.env.ibl, 0.5, 'the other env field is kept');
  assert.equal(st.light.find((l) => l.name === 'fill').intensity, 0.8);
  assert.equal(st.light.find((l) => l.name === 'key').intensity, 3, 'the key light is kept');
  assert.equal(st.set.kind, 'hangar_floor');
  // add and remove a light by name
  e.run('model_update', { name: 'crate', presentation: { patch: { light: { fill: null, add: [{ name: 'pool', kind: 'point', at: [0, 1, 0], intensity: 2, color: '#ffaa55' }] } } } });
  assert.deepEqual(e.run('model_info', { name: 'crate' }).options.presentation.light.map((l) => l.name), ['key', 'pool']);
  // an unknown env field is refused at update (it used to pass and fail at the next preview)
  assert.throws(() => e.run('model_update', { name: 'crate', presentation: { env: { environment: 0.3 } } }), /presentation: .*environment.*fields/);
  assert.throws(() => e.run('model_update', { name: 'crate', presentation: { patch: { env: { exposur: 0.3 } } } }), /did you mean "exposure"/);
  assert.throws(() => e.run('model_update', { name: 'crate', presentation: { lights: [] } }), /presentation: .*no "lights"/);
  assert.equal(e.run('model_info', { name: 'crate' }).options.presentation.env.exposure, 0.6, 'nothing stored on a refused update');
  // a scene of placed models: one cloth mark and one placement changed by id, without re-sending the parts
  const marks = Array.from({ length: 30 }, (_, i) => ({ line: [[-0.4 + i * 0.02, -0.3], [-0.4 + i * 0.02, 0.3]], w: 0.01, color: '#d9d2cf', ...(i === 7 ? { id: 'stripe' } : {}) }));
  e.run('model_create', { name: 'table', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', id: 'mat', size: [1, 1], plane: 'xz', marks }, { type: 'model', id: 'box1', model: 'crate', at: [0, 0.01, 0] }] });
  const u = e.run('model_update', { name: 'table', set: { mat: { marks: { stripe: { w: 0.03 }, 0: null, add: [{ pts: [[0, 0], [0.1, 0], [0.1, 0.1]], color: '#ffffff' }] } }, box1: { at: [0.1, 0.01, 0] } } });
  assert.ok(u.triangles > 0);
  const parts = e.run('model_info', { name: 'table' }).parts_def;
  const mat = parts.find((p) => p.id === 'mat');
  assert.equal(mat.marks.length, 30, 'one removed, one added');
  assert.equal(mat.marks.find((m) => m.id === 'stripe').w, 0.03);
  assert.ok(mat.marks.at(-1).pts, 'the new mark is appended');
  assert.deepEqual(parts.find((p) => p.id === 'box1').at, [0.1, 0.01, 0]);
  assert.throws(() => e.run('model_update', { name: 'table', set: { mat: { marks: { nosuch: { w: 1 }, 2: { w: 0.02 } } } } }), /no item "nosuch"/);
});

test('X10 item 3: a stamp instance x span places it; ribs dir hint; unread instance fields named; the render guard names bad geometry', async () => {
  const e = new Engine({ home: tmp() });
  const body = { id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], x: [-0.02, 0.02], material: 'shell' };
  const rail = { id: 'teeth', stamp: 'rail', at: [-0.1, 0.1], params: { len: 0.14, h: 0.004, tooth: 0.003, pitch: 0.01 }, x: [-0.009, 0.009], edge_highlight: 0.5 };
  const r = e.run('model_blueprint', { name: 'blk', sheet: false, blueprint: { units: 'm', views: { side: { paths: [body, rail] } } } });
  assert.ok(r.warnings.some((w) => /teeth.*edge_highlight is not read on a stamp instance/.test(w)), JSON.stringify(r.warnings));
  e.run('model_build_layers', { name: 'blk' });
  const b = e.run('model_info', { name: 'blk' }).bounds_m;
  assert.ok(Math.abs(b.max[0] - 0.02) < 1e-6 && Math.abs(b.min[0] + 0.02) < 1e-6, `the rail sits inside the body's x span ${JSON.stringify(b)}`);
  // ribs with dir "u" stack upward out of the part: the warning says why and what to write
  const ribs = { id: 'top_teeth', stamp: 'ribs', at: [-0.1, 0.1], params: { n: 10, len: 0.004, w: 0.005, gap: 0.0095, dir: 'u' }, depth: [-0.008, 0.008] };
  const r2 = e.run('model_blueprint', { name: 'blk2', sheet: false, blueprint: { units: 'm', views: { side: { paths: [body, ribs] } } } });
  assert.ok(r2.warnings.some((w) => /top_teeth.*reaches.*dir:"u" stacks the ribs along \+v.*dir:"v"/.test(w)), JSON.stringify(r2.warnings));
  // the guard: a black shot is found, and a part with a non-finite vertex is named
  const { blackShots, badGeometry, blackReply } = await import('../src/preview3/renderguard.js');
  const { Mesh } = await import('../src/model/mesh.js');
  const W = 8, H = 8, black = { rgba: new Uint8Array(W * H * 4) }, lit = { rgba: new Uint8Array(W * H * 4).fill(90) };
  assert.deepEqual(blackShots([lit, black], W, H), [1]);
  const m = new Mesh(), tex = { key: 't' };
  m.face(tex, [[0, 0, 0], [1, 0, 0], [1, 1, 0]], [0, 0, 1], [[0, 0], [1, 0], [1, 1]]);
  m.tagFaces({ pid: 0 });
  const m2 = new Mesh();
  m2.face(tex, [[0, 0, 0], [1, 0, 0], [1, 1, 0]], [0, 0, 1], [[0, 0], [1, 0], [1, 1]]);
  m2.groups.get('t').pos[4] = NaN;
  m2.tagFaces({ pid: 1 });
  m.add(m2);
  const bad = badGeometry(m, (pid) => ['body', 'teeth'][pid]);
  assert.equal(bad[0].part, 'teeth');
  assert.ok(bad[0].non_finite >= 1);
  const rep = blackReply([0], [{ label: 'iso' }], m, (pid) => ['body', 'teeth'][pid]);
  assert.match(rep.render_black, /1 view came back near-uniformly black \(iso\)/);
  assert.match(rep.render_black_next, /hide:\["teeth"\]/);
});

test('X10 item 6: problems caught at store with the real cause: rod pts:[], anchors, edge_highlight on a rod, sheet views as a list', () => {
  const e = new Engine({ home: tmp() });
  const body = { id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], x: [-0.02, 0.02] };
  const cable = { id: 'hose', pts: [], rod: { from: 'jack_a', to: [0.15, 0.05], r: 0.004, sag: 0.02 }, x_at: 0.03, edge_highlight: 0.5 };
  const bad = { id: 'sliver', pts: [[0, 0], [0.1, 0]] };
  const bp = { units: 'm', anchors: { jack_a: [-0.1, 0.05] }, views: { side: { paths: [body, cable, bad] } } };
  const r = e.run('model_blueprint', { name: 'kit', sheet: false, blueprint: bp });
  assert.equal(r.stored, false);
  assert.ok(r.problems.some((p) => /sliver/.test(p)), JSON.stringify(r.problems));
  assert.ok(!r.problems.some((p) => /anchor/.test(p)), `a valid anchor is not blamed: ${JSON.stringify(r.problems)}`);
  assert.ok(!r.problems.some((p) => /hose/.test(p)), `pts:[] on a rod is not an outline: ${JSON.stringify(r.problems)}`);
  // without the bad path it stores; pts:[] is dropped (said), edge_highlight on the rod builds and is named as doing nothing
  const r2 = e.run('model_blueprint', { name: 'kit', sheet: false, blueprint: { ...bp, views: { side: { paths: [body, cable] } } } });
  assert.equal(r2.stored, true, JSON.stringify(r2.problems));
  assert.ok(r2.auto_fixed.some((f) => /hose.*pts:\[\] dropped/.test(f)));
  assert.ok(r2.warnings.some((w) => /hose.*edge_highlight.*does nothing/.test(w)));
  const b = e.run('model_build_layers', { name: 'kit' });
  assert.ok(b.parts >= 2, JSON.stringify(b));
  // sheet views as a list of {id, ..} work; a list without ids says the right form
  const s = e.run('model_blueprint', { name: 'kit', sheet: { views: [{ id: 'plain_side', cam: 'side' }] } });
  assert.deepEqual(s.sheet_views_stored, ['plain_side']);
  assert.throws(() => e.run('model_blueprint', { name: 'kit', sheet: { views: [{ cam: 'side' }] } }), /object keyed by view id/);
});
