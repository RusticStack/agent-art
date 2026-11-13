// Y4 items 2-4: one light, shadow and falloff. Measured on a mid-grey card (#808080, rough 0.9) with a block on it,
// as the linear luminance of the output pixels.
// - a spot / point / pool light casts a real shadow (key:true = it replaces the look's sun), the reply says which
//   lights got a shadow map; shadow:{tint} warms the shadow; a small prop's shadow edge is straight (no texel steps);
// - every look gives a clearly dark cast shadow by default (shadow : lit ground at most 0.4);
// - softbox.broad does not wash a rough ground (under 3 %); contrast does not scale a fill light the user added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { resolveLights } from '../src/preview3/stagepresets.js';
import { resolveEnvironment, LOOK_PRESETS } from '../src/preview3/envpresets.js';
import { withKeyLight } from '../src/preview3/keylight.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y4l-'));
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}d`, `${p}c`, `${p}b`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];
const GREY = { color: '#808080', rough: 0.9, metal: 0 };
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const r0 = (c) => c.map(Math.round);
const dirH = (az) => [Math.sin((az * Math.PI) / 180), Math.cos((az * Math.PI) / 180)];
/** A card of 4 x 4 m (k = 1) with a block 0.3 x 1 x 0.3 m in the middle; k scales the whole scene. */
function card(e, name, k = 1, ground = GREY) {
  e.run('model_form', { name, form: { points: { ...P8(-2 * k, -0.02 * k, -2 * k, 2 * k, 0, 2 * k, 'g'), ...P8(-0.15 * k, 0, -0.15 * k, 0.15 * k, k, 0.15 * k, 'b') }, masses: [{ id: 'ground', faces: BOXF('g'), material: ground }, { id: 'block', faces: BOXF('b'), material: GREY }] } });
}
/** The camera stands on the side the shadow falls to (az = toward the light), so the block never hides its own shadow. */
const sideOf = (az) => (az === undefined || -dirH(az)[1] >= -1e-6 ? 1 : -1);
async function shot(e, name, extra = {}, k = 1, W = 480, H = 360) {
  const VIEW = { pos: [0.3 * k, 6.5 * k, 1.5 * k * sideOf(extra.az)], look: [0, 0, 0], fov: 40 };   // steep: the block hides little of the ground behind it
  const { tag, az: _az, ...args } = extra;
  const r = await e.run('model_preview', { name, renderer: 'three', views: [VIEW], size: [W, H], ...args });
  const im = decodePNG(Buffer.from(r.image)), cam = camOf({ ...VIEW, size: [W, H] });
  const at = (p3, s = 2) => { const q = cam.project(p3), c = [0, 0, 0]; let n = 0; for (let y = Math.round(q[1]) - s; y <= Math.round(q[1]) + s; y++) for (let x = Math.round(q[0]) - s; x <= Math.round(q[0]) + s; x++) { const i = (y * im.width + x) * 4; c[0] += im.data[i]; c[1] += im.data[i + 1]; c[2] += im.data[i + 2]; n++; } return c.map((v) => v / n); };
  if (process.env.Y4_OUT && tag) fs.writeFileSync(path.join(process.env.Y4_OUT, `${tag}.png`), Buffer.from(r.image));
  return { r, at, im, cam };
}
/** Shadow and lit ground for a light toward azimuth az: 0.45 m behind the block (inside its shadow) and 0.9 m to its side. */
function pair(s, az, k = 1) {
  const d = dirH(az), sh = s.at([-d[0] * 0.45 * k, 0, -d[1] * 0.45 * k]), li = s.at([d[0] * 0.9 * k, 0, d[1] * 0.9 * k]);   // lit: between the block and the light
  return { sh, li, ratio: lum(sh) / lum(li) };
}

const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());

test('Y4 #2: light fields: key on a local light, shadow {tint} on every kind; the key turns the look\'s sun off', () => {
  const [l] = resolveLights([{ name: 'lamp', kind: 'spot', at: [1, 1, 0], key: true, shadow: { soft: 6, tint: '#5a2a18' } }]);
  assert.equal(l.key, true); assert.equal(l.shadow, true); assert.equal(l.tint, '#5a2a18'); assert.equal(l.softness, 6);
  assert.equal(resolveLights([{ kind: 'pool', at: [0, 1, 0], key: true }])[0].shadow, true, 'a key casts by default');
  assert.deepEqual(resolveLights(resolveLights([{ kind: 'point', at: [0, 1, 0], key: true, shadow: { tint: '#402010' } }])).map((x) => [x.key, x.tint]), [[true, '#402010']], 'resolved lights resolve to themselves');
  assert.throws(() => resolveLights([{ kind: 'spot', at: [0, 1, 0], shadow: { tint: 'warm' } }]), /tint/);
  const a = withKeyLight({ env: { preset: 'showroom' }, light: [l] });
  assert.equal(a.env.sun.intensity, 0); assert.equal(a.env.shadow.tint, '#5a2a18'); assert.match(a.key_sun, /sun is off: lamp \(spot\)/);
  assert.equal(withKeyLight({ env: { preset: 'showroom', sun: { intensity: 2 } }, light: [l] }).env.sun.intensity, 2, 'the caller\'s sun stays');
  assert.equal(resolveEnvironment({ preset: 'showroom', shadow: { tint: '#402010' }, ibl_diffuse: 0.5 }).shadow.tint, '#402010');
  for (const k of Object.keys(LOOK_PRESETS)) assert.equal(resolveEnvironment(k).ibl_diffuse, { dusk: 0.5, studio: 0.7 }[k] ?? 1, `${k}: ibl_diffuse`);
});

test('Y4 #2: a spot, a point and a pool light each cast a real shadow as the key (one light: falloff and a dark shadow)', { skip: skip || false, timeout: 300_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    card(e, 'c');
    const out = [];
    for (const kind of ['spot', 'point', 'pool']) {
      const light = [{ name: 'lamp', kind, at: [2.2, 2.2, 0], ...(kind === 'point' ? {} : { aim: [0, 0, 0], cone: 90 }), color: '#ffffff', key: true }];
      const lit = await shot(e, 'c', { look: 'showroom', set: false, light, tag: `key-${kind}` }), p = pair(lit, 90);
      p.li = lit.at([0, 0, 0.6]); p.ratio = lum(p.sh) / lum(p.li);
      const near = lit.at([0.9, 0, 0.7]), far = lit.at([-1.2, 0, 0.9]);
      out.push(`${kind}: shadow ${r0(p.sh)} lit ${r0(p.li)} ratio ${p.ratio.toFixed(3)}; near ${r0(near)} far ${r0(far)}; ${lit.r.light_shadows}`);
      assert.ok(p.ratio < 0.45, `${kind}: a dark cast shadow behind the block (shadow ${r0(p.sh)} : lit ${r0(p.li)} = ${p.ratio.toFixed(3)})`);
      assert.ok(lum(near) > 1.25 * lum(far), `${kind}: falloff across the card (near ${r0(near)} far ${r0(far)})`);
      assert.match(lit.r.light_shadows, new RegExp(`lamp \\(${kind}, (6 x )?\\d+ px map\\)`));
      assert.match(lit.r.key_sun, /sun is off/);
    }
    console.log(out.join('\n'));
    // three shadow lights: two get a map, the reply names the one that did not
    const three = await shot(e, 'c', { look: 'showroom', set: false, light: [1, 2, 3].map((i) => ({ name: `l${i}`, kind: 'spot', at: [2, 2, i - 2], aim: [0, 0, 0], shadow: true })) });
    assert.match(three.r.light_shadows, /l1 \(spot, 2048 px map\), l2 \(spot, 2048 px map\); no shadow \(at most 2[^)]*\): l3/);
  } finally { setPreviewService(old); await s.close(); }
});

test('Y4 #2: shadow {tint} warms the shadow; a wide soft shadow keeps a dark core; a small prop has a straight shadow edge', { skip: skip || false, timeout: 300_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    card(e, 'c'); card(e, 'small', 0.1);
    const key = (sh) => [{ name: 'key', kind: 'directional', azimuth: 90, elevation: 35, intensity: 2, shadow: sh }];
    const plain = pair(await shot(e, 'c', { look: 'showroom', set: false, light: key(true) }), 90);
    const warm = pair(await shot(e, 'c', { look: 'showroom', set: false, light: key({ tint: '#6a3018', soft: 10 }), tag: 'shadow-tint' }), 90);
    console.log(`shadow plain ${r0(plain.sh)} (ratio ${plain.ratio.toFixed(3)}), tinted and soft 10 ${r0(warm.sh)} (ratio ${warm.ratio.toFixed(3)}); lit ${r0(plain.li)} / ${r0(warm.li)}`);
    assert.ok(Math.abs(plain.sh[0] - plain.sh[2]) < 6, `a plain shadow is neutral (${r0(plain.sh)})`);
    assert.ok(warm.sh[0] - warm.sh[2] > 10, `the tinted shadow is warm (${r0(warm.sh)})`);
    assert.ok(warm.ratio < 0.4, `soft 10 keeps a dark core (${warm.ratio.toFixed(3)})`);
    assert.ok(Math.abs(lum(warm.li) - lum(plain.li)) < 0.03 * lum(plain.li), 'the lit ground is unchanged');
    // the small prop (block 3 x 10 x 3 cm on a 40 cm card) at 1200 px: the shadow's long edge is a straight line
    const W = 1200, H = 900, sm = await shot(e, 'small', { look: 'showroom', set: false, light: key({ soft: 2 }), tag: 'small-shadow' }, 0.1, W, H);
    // rows across the shadow's long edge (it runs along -x from the block): per column, where the luminance crosses half way
    const xs = [], ys = [];
    for (let wx = -0.035; wx >= -0.1; wx -= 0.0025) {
      const a = sm.cam.project([wx, 0, 0.004]), b = sm.cam.project([wx, 0, 0.04]), x = Math.round(a[0]);
      const L = (y) => { const i = (Math.round(y) * sm.im.width + x) * 4; return lum([sm.im.data[i], sm.im.data[i + 1], sm.im.data[i + 2]]); };
      const lo = L(a[1]), hi = L(b[1]), mid = (lo + hi) / 2;
      for (let y = Math.round(a[1]); y < Math.round(b[1]); y++) if (L(y) <= mid && L(y + 1) > mid) { xs.push(x); ys.push(y + (mid - L(y)) / (L(y + 1) - L(y))); break; }
    }
    const n = xs.length, mx = xs.reduce((p, c) => p + c, 0) / n, my = ys.reduce((p, c) => p + c, 0) / n;
    const sl = xs.reduce((p, c, i) => p + (c - mx) * (ys[i] - my), 0) / xs.reduce((p, c) => p + (c - mx) ** 2, 0);
    const rms = Math.sqrt(ys.reduce((p, c, i) => p + (c - my - sl * (xs[i] - mx)) ** 2, 0) / n);
    console.log(`small prop: shadow edge over ${n} columns, rms ${rms.toFixed(2)} px off a straight line`);
    assert.ok(n >= 15, `the edge was found (${n} columns)`);
    assert.ok(rms < 0.6, `the edge is straight: no texel steps (rms ${rms.toFixed(2)} px)`);
  } finally { setPreviewService(old); await s.close(); }
});

test('Y4 #3: every look gives a clearly dark cast shadow by default (shadow : lit ground at most 0.4)', { skip: skip || false, timeout: 300_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    card(e, 'c');
    const out = [], bad = [];
    for (const look of Object.keys(LOOK_PRESETS)) {
      const p = pair(await shot(e, 'c', { look, set: false, az: LOOK_PRESETS[look].sun.azimuth }), LOOK_PRESETS[look].sun.azimuth);
      out.push(`${look} ${p.ratio.toFixed(3)}`);
      bad.push(...(p.ratio <= 0.4 ? [] : [`${look}: shadow ${r0(p.sh)} : lit ${r0(p.li)} = ${p.ratio.toFixed(3)}`]));
    }
    // on the look's own set floor too (showroom: studio backdrop, bay: hangar floor)
    for (const look of ['showroom', 'bay']) {
      const sh = await shot(e, 'c', { look, az: LOOK_PRESETS[look].sun.azimuth }), p = pair(sh, LOOK_PRESETS[look].sun.azimuth);
      out.push(`${look} with its set ${p.ratio.toFixed(3)}`);
      bad.push(...(p.ratio <= 0.4 ? [] : [`${look} with its set: ${p.ratio.toFixed(3)}`]));
    }
    console.log(`shadow : lit by look: ${out.join(', ')}`);
    assert.deepEqual(bad, []);
  } finally { setPreviewService(old); await s.close(); }
});

test('Y4 #3: the default bloom puts no halo round a pale hull; a low threshold is named in the reply; the help lists every env field', { skip: skip || false, timeout: 300_000 }, async () => {
  const { RENDER_LOOK_SECTION } = await import('../src/preview3/lookhelp.js');
  for (const f of ['sun {', 'ambient {', 'ibl 0', 'ibl_diffuse', 'rim {', 'softbox {', 'contrast 1..8', 'shadow {on', 'exposure', 'tone ', 'bloom {strength, radius, threshold}', 'emissive', 'sky {', 'haze, clouds']) assert.ok(RENDER_LOOK_SECTION.includes(f), `the render-look help names env ${f}`);
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const WHITE = { color: '#f2f2f0', rough: 0.5, metal: 0 };
    e.run('model_form', { name: 'hull', form: { points: P8(-0.6, 0, -0.3, 0.6, 0.5, 0.3, 'b'), masses: [{ id: 'hull', faces: BOXF('b'), material: WHITE }] } });
    const VIEW = { pos: [2.2, 1.6, 2.6], look: [0, 0.25, 0], fov: 30 }, W = 480, H = 360;
    const img = async (env) => { const r = await e.run('model_preview', { name: 'hull', renderer: 'three', look: 'bay', set: 'void', views: [VIEW], size: [W, H], ...(env ? { env } : {}) }); return { r, im: decodePNG(Buffer.from(r.image)) }; };
    const def = await img(null), off = await img({ bloom: { strength: 0 } }), low = await img({ bloom: { strength: 0.12, threshold: 0.97 } });
    // the halo: how much brighter the dark backdrop is than with bloom off (pixels that are dark with bloom off)
    const halo = (a) => { let m = 0, n = 0; for (let i = 0; i < off.im.data.length; i += 4) if (off.im.data[i] < 40 && off.im.data[i + 1] < 40) { m += a.im.data[i] - off.im.data[i]; n++; } return m / n; };
    console.log(`halo on the backdrop round a white hull (levels of 255 over bloom off): default ${halo(def).toFixed(2)}, bloom {strength:0.12, threshold:0.97} ${halo(low).toFixed(2)}`);
    assert.ok(halo(def) < 1, `the default bloom adds no halo (${halo(def).toFixed(2)})`);
    assert.equal(def.r.bloom_note, undefined);
    assert.match(low.r.bloom_note, /threshold 0\.97 is under 1\.5/);
  } finally { setPreviewService(old); await s.close(); }
});

test('Y4 #4: softbox.broad leaves a rough dark ground alone (under 3 %); contrast does not scale a fill light the user added', { skip: skip || false, timeout: 300_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    card(e, 'mat', 1, { color: '#5a1f24', rough: 0.9, metal: 0 });
    const pts = []; for (let x = -1.6; x <= 1.6; x += 0.8) for (let z = 0.6; z <= 1.8; z += 0.4) pts.push([x, 0, z]);
    const on = await shot(e, 'mat', { look: 'showroom', set: false, env: { softbox: { broad: 14 } } }), off = await shot(e, 'mat', { look: 'showroom', set: false, env: { softbox: { broad: 0 } }, tag: 'broad-off' });
    let worst = 0, where = null;
    for (const p of pts) { const a = lum(on.at(p)), b = lum(off.at(p)), d = Math.abs(a - b) / b; if (d > worst) { worst = d; where = [r0(on.at(p)), r0(off.at(p))]; } }
    console.log(`rough ground, softbox.broad 14 against 0: largest change ${(worst * 100).toFixed(1)} % (${JSON.stringify(where)})`);
    assert.ok(worst < 0.03, `the rough ground changes by ${(worst * 100).toFixed(1)} % (${JSON.stringify(where)})`);
    // a fill of 0.9 from the camera side reads the same on the block's unlit face at contrast 1.5 and at contrast 6
    card(e, 'c');
    const rig = (fill) => [{ name: 'key', kind: 'directional', azimuth: 100, elevation: 40, intensity: 2, shadow: true }, ...(fill ? [{ name: 'fill', kind: 'directional', azimuth: 0, elevation: 10, intensity: 0.9 }] : [])];
    const face = [0, 0.3, 0.15], v = {};
    for (const c of [1.5, 6]) for (const f of [0, 1]) v[`${c}/${f}`] = lum((await shot(e, 'c', { look: 'showroom', set: false, env: { contrast: c }, light: rig(f) })).at(face));
    const g15 = v['1.5/1'] - v['1.5/0'], g6 = v['6/1'] - v['6/0'];
    console.log(`fill 0.9 on the unlit face: contrast 1.5 adds ${g15.toFixed(4)}, contrast 6 adds ${g6.toFixed(4)} (linear luminance; without the fill ${v['1.5/0'].toFixed(4)} / ${v['6/0'].toFixed(4)})`);
    assert.ok(g6 > 0.85 * g15 && g6 > 5 * v['6/0'], `the fill reads the same at contrast 6 (${g6.toFixed(4)} against ${g15.toFixed(4)})`);
  } finally { setPreviewService(old); await s.close(); }
});
