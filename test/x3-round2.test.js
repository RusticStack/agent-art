// X3: round-two tester items X2 left open. Neutral made-up shapes only (boxes, a pyramid, a plate on a floor).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { camOf } from '../src/model/formcam.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { lightFromShadow, lightFromFacets, estimateLight, dirOf, angleBetween } from '../src/preview3/lightest.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x3-'));

// ---- a tiny ray tracer for made-up scenes: Lambert faces, a ground plane at y 0, hard cast shadows -------------
function boxTris(c, s, yaw = 0) {
  const [hx, hy, hz] = s.map((v) => v / 2), co = Math.cos(yaw), si = Math.sin(yaw);
  const P = (x, y, z) => [c[0] + x * co + z * si, c[1] + y, c[2] - x * si + z * co];
  const v = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz), P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz)];
  const q = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  return q.flatMap(([a, b, cc, d]) => [...v[a], ...v[b], ...v[cc], ...v[a], ...v[cc], ...v[d]]);
}
function pyramidTris(c, w, h) {
  const b = [[c[0] - w / 2, c[1], c[2] - w / 2], [c[0] + w / 2, c[1], c[2] - w / 2], [c[0] + w / 2, c[1], c[2] + w / 2], [c[0] - w / 2, c[1], c[2] + w / 2]], t = [c[0], c[1] + h, c[2]];
  return [0, 1, 2, 3].flatMap((i) => [...b[i], ...b[(i + 1) % 4], ...t]);
}
/** The neutral scene: three blocks of two materials. -> {T, G, albedo per material} */
function scene() {
  const parts = [[boxTris([0, 0.5, 0], [1, 1, 1]), 0], [pyramidTris([1.6, 0, 0.5], 1, 1.3), 1], [boxTris([-1.5, 0.7, 0.6], [0.8, 1.4, 0.8], 0.7), 0], [boxTris([0.2, 0.25, 1.6], [0.6, 0.5, 0.6], 0.3), 1]];
  const T = new Float64Array(parts.reduce((s, [t]) => s + t.length, 0)), G = new Int32Array(T.length / 9);
  let o = 0; for (const [t, g] of parts) { T.set(t, o); G.fill(g, o / 9, (o + t.length) / 9); o += t.length; }
  return { T, G, albedo: [0.8, 0.5] };
}
function hit(T, o, d) {   // nearest triangle along a ray: {t, k} | null (Moller-Trumbore)
  let best = null;
  for (let k = 0; k < T.length / 9; k++) {
    const i = k * 9, e1 = [T[i + 3] - T[i], T[i + 4] - T[i + 1], T[i + 5] - T[i + 2]], e2 = [T[i + 6] - T[i], T[i + 7] - T[i + 1], T[i + 8] - T[i + 2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [o[0] - T[i], o[1] - T[i + 1], o[2] - T[i + 2]], u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det; if (u < 0 || u > 1) continue;
    const qv = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]], v = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det; if (v < 0 || u + v > 1) continue;
    const t = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det; if (t > 1e-6 && (!best || t < best.t)) best = { t, k };
  }
  return best;
}
/** Render the scene through a camera with a key light (az, el): ambient 0.22 + key, ground albedo 0.55, sky 0.08. */
function render(sc, view, az, el, W = 200, H = 130) {
  const cam = camOf({ ...view, size: [W, H] }), L = dirOf(az, el), data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = cam.ray(x + 0.5, y + 0.5), h = hit(sc.T, cam.pos, d);
    let lum = 0.08, P, n, alb;
    if (h) {
      const i = h.k * 9, e1 = [sc.T[i + 3] - sc.T[i], sc.T[i + 4] - sc.T[i + 1], sc.T[i + 5] - sc.T[i + 2]], e2 = [sc.T[i + 6] - sc.T[i], sc.T[i + 7] - sc.T[i + 1], sc.T[i + 8] - sc.T[i + 2]];
      n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; const l = Math.hypot(...n); n = n.map((v) => v / l);
      if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0) n = n.map((v) => -v);
      P = cam.pos.map((v, k) => v + d[k] * h.t); alb = sc.albedo[sc.G[h.k]];
    } else if (d[1] < 0) { const t = -cam.pos[1] / d[1]; P = cam.pos.map((v, k) => v + d[k] * t); n = [0, 1, 0]; alb = 0.55; }
    if (P) {
      const nl = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]), lit = nl > 0 && !hit(sc.T, P.map((v, k) => v + n[k] * 1e-4), L);
      lum = alb * (0.22 + 0.9 * (lit ? nl : 0));
    }
    const v = Math.min(255, Math.round(255 * lum)); data.set([v, v, v, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const VIEW = { pos: [5.5, 4.2, 6.5], look: [0, 0.5, 0.3], fov: 42 };
const LIGHTS = [[30, 45], [120, 35], [200, 60], [290, 30], [330, 50], [80, 70]];

test('item 1: the key light from a cast shadow on a ground plane, within 15 deg for six light positions', () => {
  const sc = scene();
  let ok = 0;
  for (const [az, el] of [[120, 35], [200, 60], [290, 30], [330, 50], [160, 40], [250, 45]]) {
    const r = lightFromShadow(sc.T, VIEW, render(sc, VIEW, az, el), 0);
    assert.ok(r.azimuth !== undefined, `shadow estimate for az ${az} el ${el}: ${r.why}`);
    const a = angleBetween(r, { azimuth: az, elevation: el });
    if (a <= 15) ok++;
    assert.ok(a <= 20, `az ${az} el ${el} -> ${r.azimuth}/${r.elevation} (${a.toFixed(1)} deg)`);
    assert.ok(r.confidence > 0 && r.key_fill > 1.5, JSON.stringify(r));
  }
  assert.ok(ok >= 5, `${ok} of 6 within 15 deg`);
  // a light from behind the camera hides the shadow behind the blocks: said, not guessed
  assert.match(lightFromShadow(sc.T, VIEW, render(sc, VIEW, 30, 45), 0).why, /no cast shadow on the ground/);
});

test('item 1: the key light from facet shading by least squares per material, within 15 deg for six light positions', () => {
  const sc = scene();
  let ok = 0;
  for (const [az, el] of LIGHTS) {
    const r = lightFromFacets(sc.T, VIEW, render(sc, VIEW, az, el), sc.G);
    assert.ok(r.azimuth !== undefined, `facet estimate for az ${az} el ${el}: ${r.why}`);
    if (angleBetween(r, { azimuth: az, elevation: el }) <= 15) ok++;
  }
  assert.ok(ok >= 5, `${ok} of 6 within 15 deg`);
});

test('item 1: estimateLight combines both, reports confidence, key / fill, softness, and what it could not estimate', () => {
  const sc = scene(), ref = render(sc, VIEW, 120, 35);
  const r = estimateLight(sc.T, VIEW, ref, { ground: 0, G: sc.G, highlight: { color: '#ffffff', kelvin: 6500 } });
  assert.ok(angleBetween(r.direction, { azimuth: 120, elevation: 35 }) <= 15, JSON.stringify(r.direction));
  assert.equal(r.from, 'cast shadow + facet shading');
  assert.ok(['high', 'medium'].includes(r.confidence_level), String(r.confidence));
  assert.ok(r.key_fill > 2, String(r.key_fill));
  assert.ok(r.softness !== null && r.softness < 0.5, `a hard shadow reads as hard: ${r.softness}`);
  assert.equal(r.kelvin, 6500);
  // no ground plane: the shadow is named as not estimated, the shading still gives the direction
  const g = estimateLight(sc.T, VIEW, ref, { G: sc.G });
  assert.equal(g.from, 'facet shading');
  assert.ok(g.not_estimated.some((s) => /cast shadow: no ground plane/.test(s)) && g.not_estimated.some((s) => /softness/.test(s)), JSON.stringify(g.not_estimated));
  // an evenly lit image: nothing is claimed
  const flat = { width: 60, height: 40, data: new Uint8ClampedArray(60 * 40 * 4).fill(128) };
  const f = estimateLight(sc.T, VIEW, flat, { ground: 0, G: sc.G });
  assert.equal(f.direction, undefined);
  assert.ok(f.not_estimated.some((s) => /key direction/.test(s)));
});

// ---- through the real three.js preview (skips only when no browser is installed, like e0-preview-browser) ----------
import { Engine } from '../src/engine.js';
import { decodePNG, encodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { if (e instanceof PreviewError && e.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${e.message}`; else throw e; }
  await s.close();
}
after(() => closePreview());
const withService = async (fn) => { const s = new RenderService(); const old = setPreviewService(s); try { return await fn(); } finally { setPreviewService(old); await s.close(); } };
/** Neutral blocks on the origin (metres), two red marker cubes at known points. */
const MARKS = [[0.9, 0.05, 1.3], [-1.2, 1.25, -0.6]];
const blocks = (e, name, extra = {}) => e.run('model_create', {
  name, style: 'smooth', unwrap: false, ...extra,
  parts: [
    { type: 'box', w: 1, h: 1, d: 1, at: [0, 0, 0], color: '#b8b8b8' }, { type: 'box', w: 0.8, h: 1.4, d: 0.8, at: [-1.4, 0, 0.5], color: '#9a9a9a' },
    { type: 'box', w: 0.6, h: 0.5, d: 0.6, at: [0.4, 0, -1.3], color: '#b8b8b8' },
    ...MARKS.map((p) => ({ type: 'box', w: 0.1, h: 0.1, d: 0.1, at: [p[0], p[1] - 0.05, p[2]], color: '#ff0000' })),
  ],
});
/** Centroid of the strongly red pixels of an image region [x0, x1). */
function redAt(img, x0, x1, near) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < img.height; y++) for (let x = x0; x < x1; x++) { const i = (y * img.width + x) * 4; if (img.data[i] > 140 && img.data[i + 1] < 80 && img.data[i + 2] < 80 && Math.hypot(x - x0 - near[0], y - near[1]) < 60) { sx += x - x0; sy += y; n++; } }
  return n ? [sx / n, sy / n] : null;
}
const CAM = { pos: [4.2, 3.4, 4.8], look: [-0.2, 0.4, 0], fov: 40 };

test('item 3: a stored presentation with env is used when the call names its look (real preview render)', { skip: skipB || false, timeout: 180_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    const pres = { look: 'bay', env: { sun: { azimuth: 19, elevation: 47.5, color: '#f8f8ff' }, exposure: 0.62, ambient: { intensity: 0.15 } }, set: { kind: 'hangar_floor', color: '#2a2b2e', contact: 0.75 }, light: [{ name: 'fill', kind: 'directional', dir: [0.8, 0.3, 0.3], color: '#9fb2d6', intensity: 0.5 }] };
    blocks(e, 'st', { presentation: pres });
    const v = { views: [CAM], size: [200, 120], renderer: 'three' };
    const stored = await e.run('model_preview', { name: 'st', look: 'bay', ...v });   // the tester's call: look named, nothing else
    const explicit = await e.run('model_preview', { name: 'st', ...v, look: 'bay', env: pres.env, set: pres.set, light: pres.light });
    assert.match(stored.set, /contact 0.75/, 'the stored set, not the bay default (contact 0.55)');
    assert.match(stored.light, /^fill directional/, 'the stored lights, not the bay bounce');
    assert.match(stored.presentation, /stored presentation: env, set, light \(from the call: look\)/);
    assert.equal(stored.env, explicit.env);
    const A = decodePNG(Buffer.from(stored.image)), B = decodePNG(Buffer.from(explicit.image));
    let d = 0; for (let i = 0; i < A.data.length; i++) d += Math.abs(A.data[i] - B.data[i]);
    assert.ok(d / A.data.length < 1, `same look, env, set and lights as the explicit call (mean diff ${(d / A.data.length).toFixed(2)})`);
    const other = await e.run('model_preview', { name: 'st', look: 'showroom', ...v });
    assert.match(other.presentation, /not used: the call names look showroom/);
  });
});

test('item 9: look match panels (reference, before, after) share the framing of a placed camera at 1568x875', { skip: skipB || false, timeout: 240_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    blocks(e, 'mk');
    const size = [1568, 875], view = { ...CAM, label: 'ref' };
    const plain = await e.run('model_preview', { name: 'mk', renderer: 'three', look: 'bay', set: false, views: [view], size });
    const img = decodePNG(Buffer.from(plain.image)), cam = camOf({ ...CAM, size });
    const want = MARKS.map((p) => cam.project(p));
    const refPath = path.join(tmp(), 'ref.png'); fs.writeFileSync(refPath, encodePNG(img.width, img.height, img.data));
    const m = await e.run('model_preview', { name: 'mk', renderer: 'three', look: 'bay', set: false, views: [view], size, match: refPath });
    const sh = decodePNG(Buffer.from(m.image)), cellW = (sh.width - 6) / 3 - 6;
    for (let k = 0; k < 3; k++) {
      const x0 = 6 + k * (cellW + 6);
      for (let j = 0; j < want.length; j++) {
        const got = redAt(sh, Math.round(x0), Math.round(x0 + cellW), [want[j][0], want[j][1] + 6]);
        assert.ok(got, `panel ${k} marker ${j} found`);
        assert.ok(Math.hypot(got[0] - want[j][0], got[1] - 6 - want[j][1]) < 6, `panel ${k} marker ${j} at ${got.map(Math.round)} (camera says ${want[j].slice(0, 2).map(Math.round)})`);
      }
    }
  });
});

test('item 1: preview match with a ground plane recovers a rendered key light from the cast shadow (real render)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    blocks(e, 'lt');
    const dir = tmp(); let ok = 0;
    const tried = [[120, 40], [200, 55], [290, 35], [330, 50], [160, 30]];
    for (const [az, el] of tried) {
      const env = { sun: { azimuth: az, elevation: el }, rim: { intensity: 0 }, softbox: { intensity: 0.2 } };
      const r = await e.run('model_preview', { name: 'lt', renderer: 'three', look: 'showroom', env, set: { kind: 'studio' }, views: [CAM], size: [480, 300] });
      const ref = path.join(dir, `ref${az}.png`); fs.writeFileSync(ref, Buffer.from(r.image));
      const m = await e.run('model_preview', { name: 'lt', renderer: 'three', look: 'showroom', set: { kind: 'studio' }, views: [CAM], size: [480, 300], match: ref, ground: 0 });
      const le = m.look_match.light_estimate;
      assert.ok(le && Array.isArray(le.not_estimated), JSON.stringify(m.look_match));
      if (le.direction && angleBetween(le.direction, { azimuth: az, elevation: el }) <= 15) ok++;
      else console.log(`az ${az} el ${el}: ${JSON.stringify(le)}`);
    }
    assert.ok(ok >= 4, `${ok} of ${tried.length} within 15 deg`);
    // item 2 through the real path: the match reply scores inside the silhouette and boxes the worst regions
    const m = await e.run('model_preview', { name: 'lt', renderer: 'three', look: 'bay', views: [CAM], size: [480, 300], match: path.join(dir, 'ref120.png') });
    const sil = m.look_match.silhouette;
    assert.ok(sil && sil.mask_px > 1000 && sil.worst.length && sil.worst[0].box.length === 4 && sil.edges.f1 >= 0, JSON.stringify(sil));
  });
});

import { photoCompare } from '../src/preview3/photocompare.js';
test('item 2: compare against a full-frame photo inside the model silhouette: tone, edges, placement, worst boxes on the difference', () => {
  const W = 200, H = 120, mk = () => ({ width: W, height: H, data: new Uint8ClampedArray(W * H * 4) });
  const ref = mk(), img = mk(), mask = new Uint8Array(W * H);
  let s = 7; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648), blk = Array.from({ length: 25 * 15 }, rnd);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, obj = x >= 60 && x < 140 && y >= 30 && y < 90;
    const bg = 150 + Math.round(blk[Math.floor(y / 40) * 25 + Math.floor(x / 40)] * 80) + (x >> 4);   // a photo background filling the frame (blotches, a gradient)
    const stripe = obj && x < 100 && (x % 16 < 8) ? 50 : 0, v = obj ? 40 + stripe : bg;
    ref.data.set([v, v, v, 255], i);
    const dark = obj && x >= 100 && y >= 60;   // the render misses the stripes and is darker in one corner
    const w = obj ? (dark ? 140 : 40) : 30;
    img.data.set([w, w, w, 255], i);
    if (obj) mask[y * W + x] = 1;
  }
  const r = photoCompare(ref, img, mask, [400, 240]);
  assert.equal(r.mask_px, 80 * 60);
  const b = r.worst[0].box.map((v) => v / 2);   // boxes are in the reference's own pixels (here 2x the analysis size)
  const ix = Math.max(0, Math.min(b[2], 140) - Math.max(b[0], 100)) * Math.max(0, Math.min(b[3], 90) - Math.max(b[1], 60));
  assert.ok(ix / ((b[2] - b[0]) * (b[3] - b[1])) > 0.7, `the worst box ${JSON.stringify(r.worst[0])} sits on the darkened corner`);
  assert.ok(r.edges.recall < 0.8, `missing stripes lower the edge recall: ${JSON.stringify(r.edges)}`);
  assert.ok(r.placement.outline_on_ref_edges > 0.8, JSON.stringify(r.placement));
  assert.deepEqual(r.placement.best_shift_px, [0, 0]);
  // a silhouette drawn off the photo's object scores low; one drawn a few px off names the shift back
  const m2 = new Uint8Array(W * H); for (let y = 35; y < 95; y++) for (let x = 106; x < 186; x++) m2[y * W + x] = 1;   // drawn 46 px right, 5 px down
  const r2 = photoCompare(ref, img, m2);
  assert.ok(r2.placement.outline_on_ref_edges < r.placement.outline_on_ref_edges);
  assert.ok(r2.placement.outline_on_ref_edges < 0.5, JSON.stringify(r2.placement));
  const m3 = new Uint8Array(W * H); for (let y = 33; y < 93; y++) for (let x = 66; x < 146; x++) m3[y * W + x] = 1;   // 6 px right, 3 px down
  const r3 = photoCompare(ref, img, m3);
  assert.ok(Math.abs(r3.placement.best_shift_px[0] + 6) <= 2 && Math.abs(r3.placement.best_shift_px[1] + 3) <= 2, JSON.stringify(r3.placement));
  assert.match(photoCompare(ref, img, new Uint8Array(W * H)).why, /nothing to compare/);
});

import { rasterFaces } from '../src/preview3/lightest.js';
import { expandText } from '../src/preview3/stage.js';
import { resolveSet, resolveLights } from '../src/preview3/stagepresets.js';
/** Model silhouette through a placed camera at W x H (metres: the model's triangles from its build). */
function silhouette(e, name, view, W, H) {
  const def = modelDefs(e).get(name), { mesh } = buildModel(def, { tex: texResolver(e), getModel: (m) => modelDefs(e).get(m) });
  const n = [...mesh.groups.values()].reduce((s, g) => s + g.idx.length, 0), T = new Float64Array(n * 3);
  let o = 0; for (const g of mesh.groups.values()) for (const i of g.idx) for (let c = 0; c < 3; c++) T[o++] = g.pos[i * 3 + c] / K;
  const { id } = rasterFaces(T, camOf({ ...view, size: [W, H] }), W, H);
  return id;
}
test('item 4: a point light draws nothing in the air: no glow blob around a hot spot; bulb:true draws a small bulb', { skip: skipB || false, timeout: 180_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    blocks(e, 'gl');
    const W = 320, H = 200, base = { name: 'gl', renderer: 'three', look: 'bay', set: false, views: [CAM], size: [W, H] };
    const hot = { name: 'hot', kind: 'point', at: [0, 1.12, 0], color: '#ffb060', intensity: 25, range: 1.6 };
    const off = decodePNG(Buffer.from((await e.run('model_preview', { ...base, light: { ...hot, intensity: 0 } })).image));
    const r = await e.run('model_preview', { ...base, light: hot });
    assert.match(r.light_capped, /hot: intensity 25 -> [\d.]+ \(a surface 0.12 m away/);
    const on = decodePNG(Buffer.from(r.image)), id = silhouette(e, 'gl', CAM, W, H);
    // pixels at least 12 px from the model's silhouette: the light may change lit surfaces, never the air around them
    let far = 0, d = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let near = false; for (let dy = -12; dy <= 12 && !near; dy += 3) for (let dx = -12; dx <= 12 && !near; dx += 3) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && id[Y * W + X] >= 0) near = true; }
      if (near) continue; far++; const i = (y * W + x) * 4; d += Math.abs(on.data[i] - off.data[i]) + Math.abs(on.data[i + 1] - off.data[i + 1]) + Math.abs(on.data[i + 2] - off.data[i + 2]);
    }
    assert.ok(far > 5000 && d / far < 0.5, `mean change away from the model ${(d / far).toFixed(2)} over ${far} px`);
    // peak:false keeps the old intensity (and its glow)
    const raw = decodePNG(Buffer.from((await e.run('model_preview', { ...base, light: { ...hot, peak: false } })).image));
    let d2 = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (id[y * W + x] >= 0) continue; const i = (y * W + x) * 4; d2 += Math.abs(raw.data[i] - off.data[i]); }
    assert.ok(d2 > d, 'the uncapped light changes more of the frame');
    // a bulb is visible where the light is
    const bulbAt = [1.2, 1.6, 1.2], q = camOf({ ...CAM, size: [W, H] }).project(bulbAt);
    const b0 = decodePNG(Buffer.from((await e.run('model_preview', { ...base, light: { name: 'b', at: bulbAt, intensity: 1, range: 3 } })).image));
    const b1 = decodePNG(Buffer.from((await e.run('model_preview', { ...base, light: { name: 'b', at: bulbAt, intensity: 1, range: 3, bulb: true } })).image));
    const i = (Math.round(q[1]) * W + Math.round(q[0])) * 4;
    assert.ok(b1.data[i] + b1.data[i + 1] + b1.data[i + 2] > b0.data[i] + b0.data[i + 1] + b0.data[i + 2] + 120, `bulb pixel ${[...b1.data.slice(i, i + 3)]} vs ${[...b0.data.slice(i, i + 3)]}`);
  });
});

test('item 5: hangar walls, seam contrast and painted markings (pad, hazard, text) on the set; walls never counted in the model pixels', { skip: skipB || false, timeout: 180_000 }, async () => {
  assert.throws(() => resolveSet({ kind: 'hangar_floor', walls: { sides: ['up'] } }), /set.walls.sides must list back, left, right, front/);
  assert.throws(() => resolveSet({ markings: [{ kind: 'text' }] }), /text must be 1..40 characters/);
  const s = expandText(resolveSet({ markings: [{ kind: 'text', text: 'BAY 4', at: [1, -2], h: 0.5 }, { kind: 'pad', at: [0, 0], r: 2 }] }));
  const lines = s.markings.filter((m) => m.kind === 'line');
  assert.ok(lines.length > 8 && s.markings.at(-1).kind === 'pad');
  const xs = lines.flatMap((l) => [l.from[0], l.to[0]]), zs = lines.flatMap((l) => [l.from[1], l.to[1]]);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 1) < 0.1 && Math.abs((Math.min(...zs) + Math.max(...zs)) / 2 + 2) < 0.1, 'centred on at');
  assert.ok(Math.max(...zs) - Math.min(...zs) <= 0.51, 'letter height h');
  assert.deepEqual(resolveLights({ at: [0, 1, 0] })[0].bulb, undefined, 'no bulb unless asked');
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    blocks(e, 'hg');
    const W = 320, H = 200, base = { name: 'hg', renderer: 'three', look: 'bay', views: [{ pos: [5, 2.4, 6.5], look: [0, 0.8, 0], fov: 45 }], size: [W, H] };
    const plain = await e.run('model_preview', { ...base, set: { kind: 'hangar_floor' } });
    const walled = await e.run('model_preview', { ...base, set: { kind: 'hangar_floor', walls: true, seams: 0.3, markings: [{ kind: 'pad', at: [0, 0], size: [4, 4], color2: '#c9a640' }, { kind: 'hazard', at: [0, 2.6], size: [3, 0.4] }, { kind: 'text', text: 'BAY 4', at: [0, 3.2], h: 0.4 }] } });
    assert.match(walled.set, /3 walls/);
    assert.equal(walled.views[0].pixels, plain.views[0].pixels, 'walls are never the model');
    const A = decodePNG(Buffer.from(plain.image)), B = decodePNG(Buffer.from(walled.image));
    let top = 0; for (let y = 0; y < H * 0.3; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; top += Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2]); }
    assert.ok(top / (W * H * 0.3) > 2, `the walls change the backdrop above the horizon (${(top / (W * H * 0.3)).toFixed(2)})`);
    fs.writeFileSync(path.join(tmp(), 'hangar.png'), Buffer.from(walled.image));
  });
});
