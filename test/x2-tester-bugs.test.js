// X2: bugs the round-two outside testers hit with the shipped 3D tools, each a regression test built from the reported
// call (neutral made-up shapes only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { runTool } from '../src/mcp.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { patchBlueprint } from '../src/model/bppatch.js';
import { camOf } from '../src/model/formcam.js';
import { encodePNG } from '../src/png.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-x2-')) });
const ctx = () => ({ tex: texResolver(E), getModel: (n) => modelDefs(E).get(n) });
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const tool = async (args) => { const c = await runTool('art_model', args, (op, a) => E.run(op, a)); return c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'); };

/** Triangles of a built model in metres, with their group's texture key. */
function trisOf(name) {
  const out = [];
  for (const g of buildModel(modelDefs(E).get(name), ctx()).mesh.groups.values()) {
    if (g.overlay) continue;
    const P = (i) => [g.pos[i * 3] / K, g.pos[i * 3 + 1] / K, g.pos[i * 3 + 2] / K];
    for (let i = 0; i < g.idx.length; i += 3) out.push({ t: [P(g.idx[i]), P(g.idx[i + 1]), P(g.idx[i + 2])], key: g.tex.key });
  }
  return out;
}
/** Ray hits (distance, texture key) from o along d, nearest first. */
function hits(T, o, d) {
  const out = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const { t: [a, b, c], key } of T) {
    const e1 = sub(b, a), e2 = sub(c, a), p = cr(d, e2), det = dt(e1, p);
    if (Math.abs(det) < 1e-14) continue;
    const s = sub(o, a), u = dt(s, p) / det; if (u < 0 || u > 1) continue;
    const q = cr(s, e1), v = dt(d, q) / det; if (v < 0 || u + v > 1) continue;
    const t = dt(e2, q) / det; if (t > 1e-7) out.push({ t, key });
  }
  return out.sort((x, y) => x.t - y.t);
}
/** Open edges of a triangle set (edges not used exactly once each way). */
function openEdges(T) {
  const id = new Map(), key = (p) => p.map((x) => (Math.round(x * 2e5) / 2e5).toFixed(6)).join(',') /* 5 um weld */, vi = (p) => { const k = key(p); if (!id.has(k)) id.set(k, id.size); return id.get(k); }, E2 = new Map();
  for (const { t } of T) {
    const [a, b, c] = t.map(vi);
    if (a === b || b === c || a === c) continue;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) E2.set(`${p}>${q}`, (E2.get(`${p}>${q}`) ?? 0) + 1);
  }
  let bad = 0;
  for (const [k, n] of E2) { const [p, q] = k.split('>'); if (n !== 1 || E2.get(`${q}>${p}`) !== 1) bad++; }
  return bad;
}

test('X2 #1: decals and lines on a host wholly below depth 0 (a mat under the object) land on its faces, outside it', () => {
  const bp = { units: 'm', views: { side: { paths: [
    { id: 'mat', pts: sq(-0.3, -0.2, 0.3, 0.2), x: [-0.031, -0.027] },
    { id: 'body', pts: sq(-0.1, -0.03, 0.1, 0.03), x: [-0.02, 0.02] },
    { id: 'mk', op: 'decal', pts: sq(0.15, 0.1, 0.25, 0.15), material: 'label', host: 'mat', text: 'AB' },
    { id: 'ln', op: 'line', pts: sq(-0.25, -0.15, -0.15, -0.14) },
  ] } } };
  E.run('model_blueprint', { name: 'x2mat', blueprint: bp, sheet: false });
  E.run('model_build_layers', { name: 'x2mat' });
  E.run('model_linework', { name: 'x2mat' });
  const parts = modelDefs(E).get('x2mat').parts;
  const dec = parts.filter((p) => p.type === 'bp_decal' && p.tag === 'mk').map((p) => p.at[0]);
  assert.ok(dec.some((x) => x > -0.027) && dec.some((x) => x < -0.031), `decal faces: ${dec}`);
  const ln = parts.filter((p) => p.tag === 'ln').map((p) => p.at[0]);
  assert.ok(ln.some((x) => x > -0.027) && ln.some((x) => x < -0.031), `line faces: ${ln}`);
  // seen from +x (where the object lies), the first hit over the marking is the decal, not the mat
  const T = trisOf('x2mat'), first = hits(T, [0.5, 0.125, 0.2], [-1, 0, 0])[0];
  assert.ok(first && /^bpd:/.test(first.key) && 0.5 - first.t > -0.027, JSON.stringify(first));
  const under = hits(T, [-0.5, 0.125, 0.2], [1, 0, 0])[0];
  assert.ok(under && /^bpd:/.test(under.key), `from below too: ${JSON.stringify(under)}`);
  // a host on the + side is unchanged: one face, outside it
  const bp2 = { units: 'm', views: { side: { paths: [{ id: 'plate', pts: sq(0, 0, 0.2, 0.1), x: [0.01, 0.02] }, { id: 'mk', op: 'decal', pts: sq(0.05, 0.03, 0.15, 0.07), material: 'label', text: 'AB' }] } } };
  E.run('model_blueprint', { name: 'x2pos', blueprint: bp2, sheet: false });
  E.run('model_build_layers', { name: 'x2pos' });
  E.run('model_linework', { name: 'x2pos' });
  const d2 = modelDefs(E).get('x2pos').parts.filter((p) => p.type === 'bp_decal').map((p) => p.at[0]);
  assert.deepEqual(d2.length, 1); assert.ok(d2[0] > 0.02, `${d2}`);
});

test('X2 #2: a holed part with chamfer sections, wear, a frame and a wrap over it builds closed with the hole open', () => {
  const recv = [[0, 0], [0.24, 0], [0.26, 0.03], [0.24, 0.08], [0.02, 0.08], [-0.01, 0.04]];
  const hole = [[0.05, 0.02], [0.17, 0.02], [0.19, 0.04], [0.17, 0.06], [0.06, 0.06], [0.04, 0.04]];
  const bp = { units: 'm', edge: { w: 0.0012 }, materials: { core: { lib: 'painted_metal', color: '#3f444c', edges: 0.6 } }, views: { side: { paths: [
    { id: 'recv', pts: recv, holes: [hole], x: [-0.018, 0.018], sections: [{ at: 0, shape: 'chamfer', c: 0.004 }], material: 'core' },
    { id: 'cover', pts: sq(0.03, 0.07, 0.22, 0.095), wrap: { over: 'recv', t: 0.003 }, material: 'core' },
    { id: 'stockf', pts: sq(-0.2, 0, -0.03, 0.07), holes: [sq(-0.17, 0.02, -0.06, 0.05)], x: [-0.012, 0.012], frame: { w: 0.008 }, material: 'core' },
  ] } } };
  E.run('model_blueprint', { name: 'x2holed', blueprint: bp, sheet: false });
  const r = E.run('model_build_layers', { name: 'x2holed' });
  assert.ok(r.parts >= 3, JSON.stringify(r).slice(0, 300));
  const T = trisOf('x2holed');
  for (const [id, h] of [['recv', [0.11, 0.04]], ['stockf', [-0.115, 0.035]]]) assert.equal(hits(T, [0.5, h[1], h[0]], [-1, 0, 0]).length, 0, `${id}: the hole is open`);
  assert.ok(hits(T, [0.5, 0.01, 0.11], [-1, 0, 0]).length >= 2, 'the solid part beside the hole is there');
  // each part closed
  for (const id of ['recv', 'cover', 'stockf']) {
    E.run('model_create', { name: 'x2one', style: 'smooth', overwrite: true, parts: modelDefs(E).get('x2holed').parts.filter((p) => p.tag === id || p.id === id).map((p) => ({ ...p, parent: undefined })) });
    assert.equal(openEdges(trisOf('x2one')), 0, `${id} is closed`);
  }
});

test('X2 #5: a patch removes before it adds (remove + add of one id replaces it); replace swaps in place', () => {
  const base = { units: 'm', views: { side: { paths: [{ id: 'a', pts: sq(0, 0, 1, 1) }, { id: 'b', pts: sq(1, 0, 2, 1) }, { id: 'c', pts: sq(2, 0, 3, 1) }] } } };
  const r = patchBlueprint(base, { remove: ['side:b'], add: { side: [{ id: 'b', pts: sq(1, 0, 2, 2) }] } });
  assert.deepEqual(r.bp.views.side.paths.map((p) => p.id), ['a', 'c', 'b']);
  assert.equal(r.bp.views.side.paths[2].pts[2][1], 2);
  const q = patchBlueprint(base, { replace: { side: [{ id: 'b', pts: sq(1, 0, 2, 3), x: [0, 0.1] }] } });
  assert.deepEqual(q.bp.views.side.paths.map((p) => p.id), ['a', 'b', 'c'], 'replace keeps the layer order');
  assert.equal(q.bp.views.side.paths[1].pts[2][1], 3); assert.equal(q.changed.replaced, 1);
  assert.throws(() => patchBlueprint(base, { replace: { side: [{ id: 'zz', pts: sq(0, 0, 1, 1) }] } }), /no "zz" to replace.*use add/);
  assert.throws(() => patchBlueprint(base, { add: { side: [{ id: 'a', pts: sq(0, 0, 1, 1) }] } }), /already there; use replace/);
});

/** A reference "photo": the model's triangles filled through a camera (light on dark), PNG written to a temp dir. */
function photoOf(T, cam, file) {
  const { W, H } = cam, data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) data.set([20, 22, 26, 255], q * 4);
  for (const { t } of T) {
    const p = t.map((X) => cam.project(X)); if (p.some((x) => !x)) continue;
    const x0 = Math.max(0, Math.floor(Math.min(...p.map((v) => v[0])))), x1 = Math.min(W - 1, Math.ceil(Math.max(...p.map((v) => v[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...p.map((v) => v[1])))), y1 = Math.min(H - 1, Math.ceil(Math.max(...p.map((v) => v[1]))));
    const s = (a, b, c) => (a[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (a[1] - c[1]);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const c = [x + 0.5, y + 0.5], d1 = s(c, p[0], p[1]), d2 = s(c, p[1], p[2]), d3 = s(c, p[2], p[0]); if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) data.set([200, 204, 210, 255], (y * W + x) * 4); }
  }
  fs.writeFileSync(file, encodePNG(W, H, data));
}

test('X2 #3 #4: a camera fits from pairs with no form mass (or no model); the overlay draws and scores every part', async () => {
  const bp = { units: 'm', views: { side: { paths: [{ id: 'base', pts: sq(-0.2, 0, 0.2, 0.06), x: [-0.05, 0.05] }, { id: 'top', pts: sq(-0.1, 0.06, 0.15, 0.1), x: [-0.03, 0.03] }] } } };
  E.run('model_blueprint', { name: 'x2cam', blueprint: bp, sheet: false });
  E.run('model_build_layers', { name: 'x2cam' });
  const T = trisOf('x2cam'), cam = camOf({ pos: [0.55, 0.35, 0.45], look: [0, 0.04, 0], fov: 35, size: [360, 240] });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'x2ref-')), 'ref.png');
  photoOf(T, cam, file);
  const W = [];
  for (const x of [-0.05, 0.05]) for (const y of [0, 0.06]) for (const z of [-0.2, 0.2]) W.push([x, y, z]);
  for (const x of [-0.03, 0.03]) W.push([x, 0.1, -0.1], [x, 0.1, 0.15]);
  const pairs = W.map((X) => ({ world: X, image: cam.project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100) }));
  const r = E.run('model_form', { name: 'x2cam', form: { cameras: { ref: { image: file, fit: { pairs } } } }, overlay: { cam: 'ref' } });
  assert.ok(r.cameras.ref.rms_px < 0.5 && r.cameras.ref.residuals_px.length === pairs.length, JSON.stringify(r.cameras.ref).slice(0, 300));
  assert.match(r.cameras.ref.offset, /^centred/);
  assert.equal(r.overlay_drew.parts, 2, JSON.stringify(r.overlay_drew));
  assert.ok(r.diff.edge_precision > 0.6 && r.diff.outline_on_photo_edges > 0.8 && r.diff.outline_offset_px <= 2, JSON.stringify(r.diff));
  assert.ok(!modelDefs(E).get('x2cam').parts.some((p) => p.type === 'form'), 'a camera-only form adds no part');
  assert.doesNotMatch(r.next, /fix /);
  // a moved model is seen by the placement score
  E.run('model_blueprint', { name: 'x2cam', patch: { set: { 'side:base': { pts: sq(-0.12, 0, 0.28, 0.06) }, 'side:top': { pts: sq(-0.02, 0.06, 0.23, 0.1) } } }, sheet: false });
  E.run('model_build_layers', { name: 'x2cam' });
  const moved = E.run('model_form', { name: 'x2cam', overlay: { cam: 'ref' } });
  assert.ok(moved.diff.outline_offset_px > r.diff.outline_offset_px + 3, `${moved.diff.outline_offset_px} vs ${r.diff.outline_offset_px}`);
  // no model at all: world coordinates are enough
  const n = E.run('model_form', { name: 'x2nomodel', form: { cameras: { ref: { image: file, fit: { pairs } } } } });
  assert.ok(n.cameras.ref.rms_px < 0.5, JSON.stringify(n.cameras.ref).slice(0, 200));
  // a fit that cannot explain the marks is refused, naming the worst pairs
  const bad = pairs.map((p, i) => ({ ...p, image: i === 3 ? [p.image[0] + 150, p.image[1] - 120] : i === 7 ? [5, 5] : p.image }));
  assert.throws(() => E.run('model_form', { name: 'x2bad', form: { cameras: { ref: { image: file, fit: { pairs: bad } } } } }), /camera fit refused: .*Worst pairs: pair (3|7)/);
  // a starting camera is a prior even with 6+ pairs; cropped:true frees the offset
  const c2 = E.run('model_form', { name: 'x2nomodel', form: { cameras: { ref: { image: file, pos: [0.5, 0.3, 0.5], look: [0, 0, 0], fov: 30, fit: { pairs, cropped: true } } } } });
  assert.match(c2.cameras.ref.offset, /cropped:true/);
  // a hidden helper mass does not steer next
  const h = E.run('model_form', { name: 'x2cam', merge: { points: { a: [0, 0, 0], b: [0.01, 0, 0], c: [0, 0.01, 0] }, masses: [{ id: 'dummy', faces: [['a', 'b', 'c']], hidden: true }] } });
  assert.doesNotMatch(h.next, /dummy/);
});

test('X2 #7: sheet views on a blueprint call are stored; path is written; {fit} cameras, focus, JPEG underlays, merged strip labels', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x2sheet-'));
  const parts = [{ id: 'mat', pts: sq(-0.4, -0.25, 0.4, 0.25), x: [-0.031, -0.027] }, { id: 'body', pts: sq(-0.15, -0.03, 0.15, 0.04), x: [-0.02, 0.02], sections: [{ shape: 'chamfer' }] }];
  for (let i = 0; i < 40; i++) parts.push({ id: `rib${i}`, pts: sq(-0.14 + i * 0.007, 0.04, -0.136 + i * 0.007, 0.05), x: [-0.01 - (i % 3) * 0.002, 0.01] });
  const bp = { units: 'm', views: { side: { paths: parts } } };
  // the simple sheet route writes sheet:{path}
  const p1 = path.join(dir, 'plain.png');
  const r1 = E.run('model_blueprint', { name: 'x2sh', blueprint: bp, sheet: { path: p1 } });
  assert.ok(fs.existsSync(p1) && r1.sheet_file === p1, JSON.stringify(r1).slice(0, 200));
  E.run('model_build_layers', { name: 'x2sh' });
  // a fitted camera on a JPEG reference (900 x 238)
  const jpg = path.resolve('docs/plans/evidence/V3b/trial/sonnet-compare.jpg');
  const cam = camOf({ pos: [0.5, 0.45, 0.6], look: [0, 0, 0], fov: 25, size: [900, 238] });
  const W = []; for (const x of [-0.02, 0.02]) for (const y of [-0.03, 0.04]) for (const z of [-0.15, 0.15]) W.push([x, y, z]);
  W.push([-0.027, -0.25, -0.4], [-0.027, 0.25, 0.4]);
  E.run('model_form', { name: 'x2sh', merge: { cameras: { ref: { image: jpg, fit: { pairs: W.map((X) => ({ world: X, image: cam.project(X).slice(0, 2) })) } } } } });
  const p2 = path.join(dir, 'design.png');
  const r2 = E.run('model_blueprint', { name: 'x2sh', sheet: { path: p2, views: { q3: { cam: { fit: 'ref' }, underlay: { image: jpg, opacity: 0.5 } }, close: { cam: 'side', focus: ['body'], zoom: 2 }, strip: { cam: 'front', depth_strip: true } } } });
  assert.deepEqual(r2.sheet_views_stored, ['q3', 'close', 'strip']);
  assert.ok(fs.existsSync(p2) && r2.sheet_file === p2, 'the design sheet is written to path');
  const stored = modelDefs(E).get('x2sh').blueprint.sheet.views;
  assert.ok(stored.q3 && stored.close && stored.strip, 'the views are stored');
  const v = Object.fromEntries(r2.sheet.map((s) => [s.view, s]));
  const fr = v.q3.frame_m, aspect = (fr[2] - fr[0]) / (fr[3] - fr[1]);
  assert.ok(Math.abs(aspect - 900 / 238) < 0.02, `the fitted view is framed at the reference's shape: ${aspect}`);
  assert.ok(Array.isArray(v.q3.cam.up) && v.q3.cam.size[0] === 900, JSON.stringify(v.q3.cam));
  assert.ok(!(v.q3.notes ?? []).some((n) => /could not be read|underlay/.test(n)), JSON.stringify(v.q3.notes));
  const cf = v.close.frame_m;
  assert.ok(cf[0] > -0.2 && cf[2] < 0.2 && cf[1] > -0.06 && cf[3] < 0.08, `focus frames the body, not the mat: ${cf}`);
  assert.ok((v.strip.notes ?? []).some((n) => /labels merged/.test(n)), JSON.stringify(v.strip.notes));
  // a preview view takes the same {fit} camera at the reference size
  const pv = E.run('model_preview', { name: 'x2sh', views: [{ fit: 'ref' }], renderer: 'software' });
  assert.ok(pv.image, 'preview renders {fit:"ref"}');
});

test('X2 #6: thin concave plates (U, C, N, an arc) keep their area and stay closed under wear', () => {
  const U = [[0, 0], [0.06, 0], [0.06, 0.06], [0.05, 0.06], [0.05, 0.01], [0.01, 0.01], [0.01, 0.06], [0, 0.06]];
  const C = [[0, 0], [0.06, 0], [0.06, 0.01], [0.01, 0.01], [0.01, 0.05], [0.06, 0.05], [0.06, 0.06], [0, 0.06]];
  const N = [[0, 0], [0.01, 0], [0.01, 0.04], [0.04, 0], [0.05, 0], [0.05, 0.06], [0.04, 0.06], [0.04, 0.02], [0.01, 0.06], [0, 0.06]];
  const R = []; for (let i = 0; i <= 6; i++) { const a = Math.PI + (i / 6) * Math.PI; R.push([0.03 + 0.03 * Math.cos(a), 0.03 + 0.03 * Math.sin(a)]); } for (let i = 6; i >= 0; i--) { const a = Math.PI + (i / 6) * Math.PI; R.push([0.03 + 0.024 * Math.cos(a), 0.03 + 0.024 * Math.sin(a)]); }
  const area = (P) => Math.abs(P.reduce((s, a, i) => { const b = P[(i + 1) % P.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
  for (const [nm, pts] of [['U', U], ['C', C], ['N', N], ['arc', R]]) for (const x of [[-0.027, -0.0266], [0, 0.004]]) {
    E.run('model_blueprint', { name: 'x2thin', blueprint: { units: 'm', edge: { w: 0.0012 }, materials: { core: { lib: 'painted_metal', color: '#3f444c', edges: 0.6 } }, views: { side: { paths: [{ id: 'a', pts, x, bevel: 0, material: 'core' }] } } }, sheet: false });
    E.run('model_build_layers', { name: 'x2thin' });
    const T = trisOf('x2thin');
    let A = 0;
    for (const { t: P } of T) { const e1 = P[1].map((v, j) => v - P[0][j]), e2 = P[2].map((v, j) => v - P[0][j]), nx = (e1[1] * e2[2] - e1[2] * e2[1]) / 2; if (nx > 0) A += nx; }
    assert.ok(Math.abs(A - area(pts)) < area(pts) * 0.01, `${nm} ${x}: side area ${A.toFixed(6)} vs ${area(pts).toFixed(6)}`);
    assert.equal(openEdges(T), 0, `${nm} ${x} is closed`);
  }
});

test('X2 #8 #10: the layering statistic leaves a ground mat out and is per group; a rod placed by x_at takes its width from r', () => {
  const parts = [{ id: 'mat', pts: sq(-1, -0.6, 1, 0.6), x: [-0.031, -0.027] }, { id: 'core', pts: sq(-0.2, 0, 0.2, 0.05), x: [-0.02, 0.02], group: 'gun' },
    { id: 'cover', pts: sq(-0.15, 0.02, 0.15, 0.06), x: [-0.024, 0.024], group: 'gun', sections: [{ shape: 'chamfer' }] }, { id: 'rail', pts: sq(-0.1, 0.06, 0.1, 0.07), x: [-0.006, 0.006], group: 'gun' },
    { id: 'pin', x_at: 0.01, rod: { from: [-0.18, 0.025], to: [0.18, 0.025], r: 0.004 }, group: 'gun' }];
  const r = E.run('model_blueprint', { name: 'x2gnd', blueprint: { units: 'm', views: { side: { paths: parts } } }, sheet: false });
  assert.ok(r.stored, JSON.stringify(r).slice(0, 300));
  const b = E.run('model_build_layers', { name: 'x2gnd' });
  assert.deepEqual(b.depth.ground_left_out, ['mat']);
  assert.ok(!b.depth.flat && b.depth.planes_avg > 1.6, JSON.stringify(b.depth));
  const pin = modelDefs(E).get('x2gnd').parts.find((p) => p.tag === 'pin' || /pin/.test(p.id));
  assert.ok(pin, 'the rod is built');
  // ground:true marks it by hand
  const r2 = E.run('model_blueprint', { name: 'x2gnd2', blueprint: { units: 'm', views: { side: { paths: [{ ...parts[0], pts: sq(-0.3, -0.1, 0.3, 0.1), ground: true }, ...parts.slice(1, 4)] } } }, sheet: false });
  assert.ok(r2.stored);
  assert.deepEqual(E.run('model_build_layers', { name: 'x2gnd2' }).depth.ground_left_out, ['mat']);
});

test('X2 ship: a form-only blueprint points to preview, not build_layers; a too-big class warning names the class that fits', () => {
  const f = E.run('model_form', { name: 'x2craft', form: { points: { a: [0, 0, 0], b: [8, 0, 0], c: [0, 3, 0], d: [0, 0, 16] }, masses: [{ id: 'm', faces: [['a', 'c', 'b'], ['a', 'b', 'd'], ['a', 'd', 'c'], ['b', 'c', 'd']] }] } });
  assert.ok(f.triangles > 0);
  const r = E.run('model_blueprint', { name: 'x2craft' });
  assert.match(r.next, /^preview \{name:"x2craft"/);
  const info = JSON.stringify(E.run('model_info', { name: 'x2craft' }));
  assert.match(info, /set the class: update \{name:\\"x2craft\\", class:\\"vehicle_(small|large)\\"\}/);
});
