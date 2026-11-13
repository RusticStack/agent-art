// X6: round-three tester items (an object with loose pieces lying on a cloth mat, seen from above at an angle).
// Neutral made-up shapes only: blocks, plates, a thin sheet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { camOf } from '../src/model/formcam.js';
import { dirOf, angleBetween } from '../src/preview3/lightest.js';
import { lightFromReceiver, receiverPlane } from '../src/preview3/lightground.js';
import { filterDef, groundParts } from '../src/model/partfilter.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x6-'));
const EV = process.env.X6_EVIDENCE || null;   // a folder: smoke renders are written there to look at

// ---- a tiny ray tracer: Lambert faces, hard cast shadows, the receiver is a thin sheet in the triangle list ----------
function boxTris(c, s, yaw = 0) {
  const [hx, hy, hz] = s.map((v) => v / 2), co = Math.cos(yaw), si = Math.sin(yaw);
  const P = (x, y, z) => [c[0] + x * co + z * si, c[1] + y, c[2] - x * si + z * co];
  const v = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz), P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz)];
  const q = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  return q.flatMap(([a, b, cc, d]) => [...v[a], ...v[b], ...v[cc], ...v[a], ...v[cc], ...v[d]]);
}
function hit(T, o, d) {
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
/** Casters (flat blocks lying on the sheet, like loose pieces on a mat) and the sheet (the receiver), y up. */
function matScene() {
  const Tc = [...boxTris([0, 0.07, 0], [0.9, 0.1, 0.25], 0.2), ...boxTris([0.55, 0.05, 0.45], [0.3, 0.06, 0.12], -0.5), ...boxTris([-0.5, 0.11, -0.35], [0.2, 0.18, 0.2], 0.3), ...boxTris([-0.15, 0.2, 0.05], [0.12, 0.12, 0.12])];
  const Tr = boxTris([0, 0.01, 0], [2.4, 0.02, 1.8]);
  return { Tc: new Float64Array(Tc), Tr: new Float64Array(Tr) };
}
/** Render: casters albedo 0.5, sheet albedo 0.5 with a falloff (brighter toward +x by `fall`), ambient 0.2 + key. */
function render(sc, view, az, el, fall = 0.6, W = 220, H = 140) {
  const T = new Float64Array(sc.Tc.length + sc.Tr.length); T.set(sc.Tc); T.set(sc.Tr, sc.Tc.length);
  const nc = sc.Tc.length / 9, cam = camOf({ ...view, size: [W, H] }), L = dirOf(az, el), data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = cam.ray(x + 0.5, y + 0.5), h = hit(T, cam.pos, d);
    let lum = 0.05;
    if (h) {
      const i = h.k * 9, e1 = [T[i + 3] - T[i], T[i + 4] - T[i + 1], T[i + 5] - T[i + 2]], e2 = [T[i + 6] - T[i], T[i + 7] - T[i + 1], T[i + 8] - T[i + 2]];
      let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; const l = Math.hypot(...n); n = n.map((v) => v / l);
      if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0) n = n.map((v) => -v);
      const P = cam.pos.map((v, k) => v + d[k] * h.t), recv = h.k >= nc;
      const alb = recv ? 0.5 * (1 + fall * (P[0] / 1.2)) / (1 + fall) * 1.4 : 0.5;
      const nl = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]), lit = nl > 0 && !hit(T, P.map((v, k) => v + n[k] * 1e-4), L);
      lum = alb * (0.2 + 0.85 * (lit ? nl : 0));
    }
    const v = Math.min(255, Math.round(255 * lum)); data.set([v, v, v, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const VIEW = { pos: [0.9, 2.1, 1.7], look: [0, 0, 0], fov: 45 };   // from above at an angle, the sheet fills the frame

test('item 1: the light from the shadows on a ground PART (the sheet fills the frame), with its falloff', () => {
  const sc = matScene();
  const pl = receiverPlane(sc.Tr, VIEW.pos);
  assert.ok(pl.n[1] > 0.99 && Math.abs(pl.d - 0.02) < 1e-6, JSON.stringify(pl));
  let ok = 0;
  for (const [az, el] of [[120, 35], [200, 50], [290, 40], [40, 45], [250, 30]]) {
    const r = lightFromReceiver(sc.Tc, sc.Tr, VIEW, render(sc, VIEW, az, el));
    assert.ok(r.azimuth !== undefined, `az ${az} el ${el}: ${r.why}`);
    const a = angleBetween(r, { azimuth: az, elevation: el });
    if (a <= 15) ok++; else console.log(`az ${az} el ${el} -> ${r.azimuth}/${r.elevation} (${a.toFixed(1)})`);
    assert.ok(r.confidence > 0 && r.dir.length === 3, JSON.stringify(r));
    // the falloff: brighter toward +x, about (1 + 0.6) / (1 - 0.6) end to end
    assert.ok(r.falloff && r.falloff.toward_model[0] > 0.9 && r.falloff.ratio > 2, JSON.stringify(r.falloff));
  }
  assert.ok(ok >= 4, `${ok} of 5 within 15 deg`);
  // an evenly lit sheet: no falloff claimed
  const even = lightFromReceiver(sc.Tc, sc.Tr, VIEW, render(sc, VIEW, 120, 35, 0));
  assert.ok(even.falloff.ratio < 1.15 && /evenly lit/.test(even.falloff.note), JSON.stringify(even.falloff));
});

test('item 1: a vertical ground sheet (an object drawn in its side view lying on a mat) is read in its own plane', () => {
  // the same scene turned 90 deg about x: the sheet is the z plane, the casters stand off it along +z
  const rot = (T) => { const o = new Float64Array(T.length); for (let i = 0; i < T.length; i += 3) { o[i] = T[i]; o[i + 1] = -T[i + 2]; o[i + 2] = T[i + 1]; } return o; };
  const sc0 = matScene(), sc = { Tc: rot(sc0.Tc), Tr: rot(sc0.Tr) };
  const view = { pos: [0.9, -1.7, 2.1], look: [0, 0, 0], fov: 45, up: [0, 0, 1] };
  const pl = receiverPlane(sc.Tr, view.pos);
  assert.ok(pl.n[2] > 0.99, JSON.stringify(pl.n));
  // light toward +z (off the sheet), tipped toward +x and -y
  const want = [0.5, -0.35, 0.79], l = Math.hypot(...want), w = want.map((v) => v / l);
  const az = ((Math.atan2(w[0], w[2]) * 180) / Math.PI + 360) % 360, el = (Math.asin(w[1]) * 180) / Math.PI;
  const r = lightFromReceiver(sc.Tc, sc.Tr, view, render(sc, view, az, el, 0));
  assert.ok(r.azimuth !== undefined, r.why);
  assert.ok(angleBetween(r, { azimuth: az, elevation: el }) <= 15, `${JSON.stringify(r)} vs ${az}/${el}`);
});

// ---- a made-up object on a mat, built from a blueprint (the mat is a drawn path with ground:true) ------------------
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
const R = (x0, y0, x1, y1) => [[x1, y1], [x0, y1], [x0, y0], [x1, y0]];
const MAT_PATHS = [
  { id: 'mat', pts: R(-0.5, -0.35, 0.5, 0.35), x: [-0.023, -0.02], material: 'mat', bevel: 0, ground: true },
  { id: 'mk_line', op: 'decal', pts: R(0.3, -0.3, 0.45, -0.27), material: 'paint', host: 'mat' },
  { id: 'body', pts: R(-0.25, -0.04, 0.2, 0.06), x: [-0.02, 0.02], material: 'shell' },
  { id: 'grip', pts: R(-0.1, -0.16, -0.04, -0.04), x: [-0.02, 0.015], material: 'shell' },
  { id: 'piece', pts: R(0.15, 0.15, 0.3, 0.2), x: [-0.02, 0.01], material: 'shell' },
  { id: 'cube', pts: R(-0.35, 0.12, -0.27, 0.2), x: [-0.02, 0.06], material: 'shell' },
];
function matModel(e, name = 'mk', extra = []) {
  const r = e.run('model_blueprint', { name, sheet: false, blueprint: { units: 'm', views: { side: { paths: [...MAT_PATHS, ...extra] } }, materials: { mat: { color: '#c02828' }, shell: { color: '#8a8a8a' }, paint: { color: '#f0f0f0' } } } });
  assert.equal(r.stored, true, JSON.stringify(r.problems));
  e.run('model_build_layers', { name }); e.run('model_linework', { name });
  return name;
}
const redPx = (img) => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 90 && img.data[i] > img.data[i + 1] * 1.8 && img.data[i] > img.data[i + 2] * 1.8) n++; return n; };

test('item 3: hide / only / frame are honoured by a turntable at rest; the reply states the cell and sheet size', () => {
  const e = new Engine({ home: tmp() });
  matModel(e);
  const base = { name: 'mk', views: 'turntable', renderer: 'software', size: 128 };
  const all = e.run('model_preview', base), hid = e.run('model_preview', { ...base, hide: ['mat'] });
  const A = decodePNG(Buffer.from(all.image)), B = decodePNG(Buffer.from(hid.image));
  assert.ok(redPx(A) > 2000, `the mat shows without hide (${redPx(A)} px)`);
  assert.equal(redPx(B), 0, 'hide:["mat"] leaves the mat out of every cell');
  assert.match(hid.shown, /hidden \(mat, mk_line/, 'the decal on the mat goes with it');
  // the subject fills more of each cell once the mat no longer sets the framing
  assert.ok(hid.views[2].pixels > 1500, JSON.stringify(hid.views));
  assert.match(hid.turntable, /^8 cells of about 128 px wide in 3 columns, sheet \d+x\d+ px; size:<px> sets each cell/);
  // only keeps the named parts; frame fits the views to parts and keeps the rest in the shot
  const only = e.run('model_preview', { ...base, only: 'body,grip' });
  assert.equal(redPx(decodePNG(Buffer.from(only.image))), 0);
  const fr = e.run('model_preview', { ...base, frame: 'body' });
  assert.ok(redPx(decodePNG(Buffer.from(fr.image))) > 0);
  // a 512 px cell is allowed
  const big = e.run('model_preview', { ...base, size: 512, hide: ['mat'] });
  assert.ok(decodePNG(Buffer.from(big.image)).width >= 1500, big.turntable);
  assert.throws(() => e.run('model_preview', { ...base, hide: ['nope'] }), /hide: "nope" is not a part of "mk" \(parts: .*body/);
});

test('item 3: hide / only on the form overlay, the design sheet model underlay and compare', () => {
  const e = new Engine({ home: tmp() });
  matModel(e);
  const img = path.join(tmp(), 'ref.png');
  const p = e.run('model_preview', { name: 'mk', renderer: 'software', views: [{ pos: [0.75, 0.25, 0.35], look: [0, 0, 0], fov: 50 }], size: [160, 100] });
  fs.writeFileSync(img, Buffer.from(p.image));
  e.run('model_form', { name: 'mk', form: { cameras: { ref: { image: img, pos: [0.75, 0.25, 0.35], look: [0, 0, 0], fov: 50 } } } });
  const o1 = e.run('model_form', { name: 'mk', overlay: { cam: 'ref' } }), o2 = e.run('model_form', { name: 'mk', overlay: { cam: 'ref', hide: ['mat'] } });
  assert.ok(o2.overlay_drew.triangles < o1.overlay_drew.triangles, `${o2.overlay_drew.triangles} < ${o1.overlay_drew.triangles}`);
  const c1 = e.run('model_compare', { name: 'mk' }), c2 = e.run('model_compare', { name: 'mk', hide: ['mat'] });
  assert.notDeepEqual(c1.views ?? c1.results, c2.views ?? c2.results);
  const s2 = e.run('model_blueprint', { name: 'mk', sheet: { views: { v1: { cam: 'side', underlay: 'model' } }, hide: ['mat'] } });
  assert.ok(s2.image && !s2.sheet_note, JSON.stringify(s2.sheet).slice(0, 300));
});

import { aimFromView } from '../src/preview3/aimlight.js';
test('item 2: a light aimed from a shadow seen in the image (tip, base, top) comes back as the model direction', () => {
  const cam = { pos: [1.2, 1.6, 2.0], look: [0, 0, 0], fov: 40, size: [800, 500] }, C = camOf(cam), plane = { n: [0, 1, 0], d: 0 };
  for (const [az, el] of [[60, 40], [200, 30], [310, 55]]) {
    const L = dirOf(az, el), base = [0.2, 0, -0.1], top = [0.2, 0.3, -0.1], k = 0.3 / L[1], tip = [top[0] - L[0] * k, 0, top[2] - L[2] * k];
    const px = (p) => C.project(p).slice(0, 2);
    const r = aimFromView({ shadow: { tip: px(tip), base: px(base), top: px(top) } }, cam, plane);
    assert.ok(angleBetween(r, { azimuth: az, elevation: el }) < 1, `${az}/${el} -> ${r.azimuth}/${r.elevation}`);
    assert.match(r.echo, /dir \[.*\] in model space .* shadows fall toward the/);
    // no top: the elevation given is used, the bearing still comes from the shadow
    const r2 = aimFromView({ shadow: { tip: px(tip), base: px(base) }, elevation: el }, cam, plane);
    assert.ok(angleBetween(r2, { azimuth: az, elevation: el }) < 1);
  }
  // "from the upper left of the frame": the light is on the far left side, shadows fall toward the lower right
  const u = aimFromView({ from: 'upper left', elevation: 35 }, cam, plane);
  assert.match(u.echo, /shadows fall toward the lower right/);
  assert.equal(u.elevation, 35);
  assert.throws(() => aimFromView({ from: 'sideways' }, cam, plane), /from must be one of upper left/);
});

test('item 2: light from_view through a fitted form camera on a preview; the ground sheet sets "up" (a vertical mat)', () => {
  const e = new Engine({ home: tmp() });
  matModel(e);
  const cam = { pos: [0.75, 0.25, 0.35], look: [0, 0, 0], fov: 50, up: [1, 0, 0], size: [480, 300] };
  e.run('model_form', { name: 'mk', form: { cameras: { ref: cam } } });
  const r = e.run('model_preview', { name: 'mk', renderer: 'software', views: [{ fit: 'ref' }], light: [{ name: 'key', from_view: { cam: 'ref', from: 'upper right', elevation: 40 } }] });
  assert.ok(r.aimed && /^light\[0\] key: from the upper right of the frame, elevation 40 deg: dir \[/.test(r.aimed[0]), JSON.stringify(r.aimed));
  const dir = JSON.parse(r.aimed[0].match(/dir (\[[^\]]+\])/)[1]);
  assert.ok(Math.abs(dir[0] - Math.sin(40 * Math.PI / 180)) < 0.02, `40 deg off the mat, whose normal is +x: ${dir}`);
  // stored in a presentation: converted once at update, echoed
  const u = e.run('model_update', { name: 'mk', presentation: { look: 'showroom', light: [{ name: 'key', from_view: { cam: 'ref', toward: [400, 40] } }] } });
  assert.ok(u.aimed && /presentation.light\[0\] key: toward image \[400,40\]/.test(u.aimed[0]), JSON.stringify(u.aimed));
});

test('item 4: to_form on a part with a cut aimed at it (by its path id) carries the cut; form {list:"parts"} is short', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_blueprint', { name: 'tf', sheet: false, blueprint: { units: 'm', views: { side: { paths: [
    { id: 'body', pts: R(-0.25, -0.04, 0.2, 0.06), x: [-0.02, 0.02] },
    { id: 'grip', pts: R(-0.1, -0.16, -0.04, -0.03), x: [-0.015, 0.015] },
    { id: 'hole', op: 'cut', pts: R(-0.08, -0.12, -0.06, -0.08), x: [-0.03, 0.03] },
  ] } } } });
  assert.equal(r.stored, true);
  e.run('model_build_layers', { name: 'tf' });
  const L = e.run('model_form', { name: 'tf', list: 'parts' });
  assert.deepEqual(L.parts, ['body', 'grip (1 cut)']);
  assert.ok(JSON.stringify(L).length < 400, 'a short reply');
  // the tester's two failing calls: the bare path id, and the part id with a cut aimed at it
  const c = e.run('model_form', { name: 'tf', to_form: { part: 'grip', facets: 80, as: 'grip_f' } });
  assert.equal(c.to_form.cuts_carried, 1);
  assert.ok(c.to_form.faces > 6, 'the hole is in the mass');
  assert.ok(c.triangles > 0);
  assert.throws(() => e.run('model_form', { name: 'tf', to_form: { part: 'stock' } }), /Convertible: body/);
});

test('item 5: a revolve with its axis outside the outline warns with the likely axis; stamps say how they grew and warn past the host', () => {
  const e = new Engine({ home: tmp() });
  const base = [{ id: 'body', pts: R(-0.15, 0.0, 0.12, 0.05), x: [-0.015, 0.015] }];
  e.run('model_blueprint', { name: 'rv', sheet: false, blueprint: { units: 'm', views: { side: { paths: base } } } });
  // the tester's call: a small pin outline with revolve {axis:0} (axis read as "along u"): a ring of radius 0.14 m
  const r = e.run('model_blueprint', { name: 'rv', sheet: false, patch: { add: { side: [{ id: 'pin', pts: R(0.02, 0.12, 0.04, 0.14), x: [0.008, 0.0145], revolve: { axis: 0 } }] } } });
  assert.equal(r.stored, true);
  assert.ok(r.warnings && /"pin": revolve axis v=0 lies outside the outline \(v 0.12..0.14\): it builds a ring of radius 0.14 m.*revolve:true turns it about its own middle \(v=0.13\)/.test(r.warnings[0]), JSON.stringify(r.warnings));
  // a rail stamp placed at the front end grows forward (+u) past the body
  const s = e.run('model_blueprint', { name: 'rv', sheet: false, patch: { add: { side: [{ stamp: 'rail', id_prefix: 'teeth', at: [0.05, 0.045], params: { len: 0.17 }, depth: [-0.01, 0.01] }] } } });
  assert.ok(s.stamps_grew.some((g) => /^teeth \(rail\) from at \[0.05,0.045\]: \+u 0.17 m/.test(g)), JSON.stringify(s.stamps_grew));
  assert.ok(s.warnings.some((w) => /stamp "teeth" \(rail\) reaches 0.1 m past its host "body".*grows from at along \+u \(len\)/.test(w)), JSON.stringify(s.warnings));
});

test('item 6: id case and an oversized bevel are fixed with a note; a rejected first store names every problem', () => {
  const e = new Engine({ home: tmp() });
  // the tester's two retries: id_prefix "magA" and a 2 mm bevel on a 3.5 mm part
  const r = e.run('model_blueprint', { name: 'fx', sheet: false, blueprint: { units: 'm', views: { side: { paths: [
    { id: 'body', pts: R(-0.15, 0.0, 0.12, 0.05), x: [-0.015, 0.015] },
    { id: 'Lid', pts: R(-0.1, 0.05, 0.0, 0.06), x: [-0.00175, 0.00175], bevel: 0.002 },
    { id: 'lid_cut', op: 'cut', pts: R(-0.08, 0.052, -0.06, 0.058), x: [-0.01, 0.01] },
    { stamp: 'bolt', id_prefix: 'magA', at: [0.05, 0.02], depth: [0.015, 0.018] },
  ] } } } });
  assert.equal(r.stored, true, JSON.stringify(r.problems));
  assert.ok(r.auto_fixed.some((f) => /path id "Lid" -> "lid"/.test(f)) && r.auto_fixed.some((f) => /id_prefix "magA" -> "maga"/.test(f)), JSON.stringify(r.auto_fixed));
  assert.ok(r.auto_fixed.some((f) => /"lid": bevel 0.002 m > half the depth \(0.0035 m\): clamped to 0.00158 m/.test(f)), JSON.stringify(r.auto_fixed));
  // three broken paths: all three named in one reply
  const bad = e.run('model_blueprint', { name: 'fx2', sheet: false, blueprint: { units: 'm', views: { side: { paths: [
    { id: 'a', pts: R(0, 0, 0.1, 0.1), x: [0.01, 0] }, { id: 'b', pts: [[0, 0], [0.1, 0]], x: [-0.01, 0.01] }, { id: 'c', pts: R(0, 0, 0.1, 0.1), round: 3, x: [-0.01, 0.01] },
  ] } } } });
  assert.equal(bad.stored, false);
  assert.equal(bad.problems.length, 3, JSON.stringify(bad.problems));
  assert.ok(['"a"', '"b"', '"c"'].every((id) => bad.problems.some((p) => p.includes(id))));
});

test('item 9: a composition of placed models is judged on the sum of their budgets; the review leaves a ground sheet out', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'piece', style: 'smooth', class: 'fp_weapon', unwrap: false, parts: [{ type: 'cylinder', r: 0.02, h: 0.3, segments: 64, array: { count: 30, step: [0.01, 0, 0] } }] });
  const one = e.run('model_info', { name: 'piece' });
  const sc = e.run('model_create', { name: 'scene1', style: 'smooth', unwrap: false, parts: [{ type: 'model', model: 'piece' }, { type: 'model', model: 'piece', at: [0.2, 0, 0] }, { type: 'box', w: 1, h: 0.004, d: 0.8, at: [0, -0.01, 0] }] });
  assert.ok((one.triangles ?? 0) * 2 > 8000, `the pieces together pass a prop budget (${one.triangles})`);
  assert.ok(!(sc.warnings || []).some((w) => /over the prop budget/.test(w)), JSON.stringify(sc.warnings));
  assert.match(JSON.stringify(sc), /composition of 2 placed models \(piece\): \d+ triangles within the sum of their class budgets/);
  // the design review: the ground sheet is not the main mass
  const r = e.run('model_blueprint', { name: 'rv9', sheet: false, review: true, blueprint: { units: 'm', views: { side: { paths: [
    { id: 'mat', pts: R(-0.5, -0.35, 0.5, 0.35), x: [-0.023, -0.02], ground: true },
    { id: 'body', pts: [[0.2, 0.06], [-0.25, 0.06], [-0.25, -0.04], [-0.1, -0.04], [-0.1, -0.16], [-0.04, -0.16], [-0.04, -0.04], [0.2, -0.04]], x: [-0.02, 0.02] },
  ] } } } });
  assert.ok(!JSON.stringify(r.review).includes('of mat'), JSON.stringify(r.review.hints));
});

test('item 7: build_layers states the built thickness against real widths and names thin parts; width / section shortcuts', () => {
  const e = new Engine({ home: tmp() });
  const paths = (g) => [
    { id: 'receiver', pts: R(-0.2, 0, 0.15, 0.06), x: [-0.005, 0.005] },
    { id: 'grip', pts: R(-0.08, -0.12, -0.03, 0), ...g },
    { id: 'mag', pts: R(0.0, -0.15, 0.04, 0), x: [-0.004, 0.004] },
    { id: 'stock', pts: R(-0.4, -0.02, -0.2, 0.05), x: [-0.005, 0.005] },
  ];
  e.run('model_blueprint', { name: 'w7', sheet: false, blueprint: { units: 'm', views: { side: { paths: paths({ x: [-0.004, 0.004] }) } } } });
  const b = e.run('model_build_layers', { name: 'w7' });
  assert.equal(b.thickness.thickness_m, 0.01);
  assert.ok(['receiver', 'grip', 'magazine', 'stock'].every((r) => b.thickness.thin.some((t) => t.startsWith(`${r} `))), JSON.stringify(b.thickness));
  assert.match(b.thickness.hint, /edge-on \(turntable 0 and 180 deg\) it is a thin plate/);
  if (EV) fs.writeFileSync(path.join(EV, 'item7-before-thin-turntable.png'), Buffer.from(e.run('model_preview', { name: 'w7', views: 'turntable', renderer: 'software', size: 160 }).image));
  // one field sets the grip's width and chamfer
  const s = e.run('model_blueprint', { name: 'w7', sheet: false, patch: { remove: ['side:grip'], add: { side: [paths({ section: { w: 0.03, c: 0.005 } })[1]] } } });
  assert.equal(s.stored, true, JSON.stringify(s.problems));
  const grip = modelDefsOf(e, 'w7').blueprint.views.side.paths.find((p) => p.id === 'grip');
  assert.deepEqual(grip.x, [-0.015, 0.015]); assert.deepEqual(grip.sections, [{ at: 0, shape: 'chamfer', c: 0.005 }]);
  const b2 = e.run('model_build_layers', { name: 'w7' });
  assert.ok(!b2.thickness.thin.some((t) => t.startsWith('grip ')), JSON.stringify(b2.thickness));
  if (EV) {
    e.run('model_blueprint', { name: 'w7', sheet: false, patch: { set: { 'side:receiver': { x: [-0.018, 0.018] }, 'side:mag': { x: [-0.012, 0.012] }, 'side:stock': { x: [-0.02, 0.02] } } } });
    e.run('model_build_layers', { name: 'w7' });
    fs.writeFileSync(path.join(EV, 'item7-after-widths-turntable.png'), Buffer.from(e.run('model_preview', { name: 'w7', views: 'turntable', renderer: 'software', size: 160 }).image));
  }
});
import { modelDefs as modelDefsAll } from '../src/modelops.js';
const modelDefsOf = (e, n) => modelDefsAll(e).get(n);

// ---- through the real three.js preview (skips only when no browser is installed) ----------------------------------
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
const MCAM = { pos: [0.75, 0.25, 0.35], look: [0, 0, 0], fov: 50, up: [1, 0, 0] };

test('item 1: preview match reads the key light when the mat is a model part (was: confidence 0, "too little ground plane in view")', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    matModel(e);
    const dir = tmp(), v = { name: 'mk', renderer: 'three', look: 'showroom', set: false, views: [MCAM], size: [480, 300] };
    let ok = 0;
    for (const [az, el] of [[70, 20], [100, 35], [60, 45]]) {
      const ref = path.join(dir, `r${az}.png`);
      fs.writeFileSync(ref, Buffer.from((await e.run('model_preview', { ...v, env: { sun: { azimuth: az, elevation: el }, rim: { intensity: 0 }, softbox: { intensity: 0.2 } } })).image));
      const m = await e.run('model_preview', { ...v, match: ref });
      const le = m.look_match.light_estimate;
      assert.deepEqual(le.ground_parts, ['mat'], 'the path drawn with ground:true is the receiver');
      assert.ok(le.shadow && le.shadow.shadow_px > 0, JSON.stringify(le));
      if (le.direction && angleBetween(le.direction, { azimuth: az, elevation: el }) <= 20) ok++; else console.log(az, el, JSON.stringify(le));
      assert.ok(m.look_match.silhouette.mask_px > 0);
      if (EV && az === 70) fs.writeFileSync(path.join(EV, 'item1-match-ground-part.png'), Buffer.from(m.image));
    }
    assert.ok(ok >= 2, `${ok} of 3 within 20 deg`);
    // a named ground part works the same; a wrong id names the parts
    const m2 = await e.run('model_preview', { ...v, match: path.join(dir, 'r70.png'), ground: 'mat' });
    assert.deepEqual(m2.look_match.light_estimate.ground_parts, ['mat']);
    await assert.rejects(e.run('model_preview', { ...v, match: path.join(dir, 'r70.png'), ground: 'floor' }), /ground: "floor" is not a part of "mk"/);
  });
});

/** Dark bevelled bars in front of a mid-grey card (item 8). */
function barsModel(e, eh = 0.45) {
  const bar = (id, y, mat, extra = {}) => ({ id, pts: R(-0.2, y, 0.2, y + 0.05), x: [-0.02, 0.02], bevel: 0.006, material: mat, ...extra });
  e.run('model_blueprint', { name: 'mt', sheet: false, blueprint: { units: 'm', materials: { card: { color: '#808080', metal: 0, rough: 0.9 }, poly: { lib: 'polymer' }, gm: { lib: 'gunmetal' }, da: { lib: 'dark_anodised' } }, views: { side: { paths: [
    { id: 'card', pts: R(-0.28, -0.06, 0.28, 0.33), x: [-0.03, -0.025], material: 'card' },
    bar('p1', 0.26, 'poly'), bar('g1', 0.18, 'gm'), bar('d1', 0.1, 'da'), bar('p2', 0.02, 'poly', eh ? { edge_highlight: eh } : {}),
  ] } } } });
  return e.run('model_build_layers', { name: 'mt' });
}
test('item 8: edge_highlight puts the bevel faces of a part in a brighter tone of its colour (flat faces keep theirs)', () => {
  const e = new Engine({ home: tmp() });
  barsModel(e);
  const def = modelDefsOf(e, 'mt'), p2 = def.parts.find((p) => p.id === 'bp:p2');
  assert.equal(p2.edge_highlight, 0.45);
  const { mesh } = buildModel(def, { tex: texResolver(e), getModel: (m) => modelDefsAll(e).get(m) });
  const keys = [...mesh.groups.values()].map((g) => g.tex?.key ?? g.tex?.name ?? '');
  assert.equal(highlightOf('#272b30', 0.45), '#5c5e5d');
  assert.ok(keys.some((k) => String(k).startsWith('color:#5c5e5d|s:0:0.5|')), `a highlight colour group with the part's material: ${keys.join(', ')}`);
  assert.match(e.run('model_blueprint', { name: 'mt', sheet: false, patch: { set: { 'side:p2': { edge_highlight: 3 } } } }).problems[0], /edge_highlight amount must be 0..1/);
});
import { buildModel } from '../src/model3d.js';
import { highlightOf } from '../src/model/edgehl.js';
import { texResolver } from '../src/modelops.js';

test('item 8: against a mid-grey card, dark polymer faces stay dark and an edge_highlight bevel catches a bright rim (real render)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const lum = (img, p) => { const i = (Math.round(p[1]) * img.width + Math.round(p[0])) * 4; return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; };
    const cam = { pos: [0.42, 0.36, 0.2], look: [0.08, 0.13, 0], fov: 32 }, size = [640, 420], C = camOf({ ...cam, size });
    const shot = async (eh, look) => { const e = new Engine({ home: tmp() }); barsModel(e, eh); return decodePNG(Buffer.from((await e.run('model_preview', { name: 'mt', renderer: 'three', look, set: false, light: [{ name: 'key', kind: 'directional', azimuth: 70, elevation: 55, intensity: 2.5, color: '#fff2e0' }], views: [cam], size })).image)); };
    for (const look of ['showroom', 'dusk']) {
      const on = await shot(0.45, look), off = await shot(0, look);
      const card = lum(on, C.project([-0.025, -0.035, 0.1])), face = lum(on, C.project([0.0201, 0.04, 0.12])), rimOn = lum(on, C.project([0.017, 0.067, 0.12])), rimOff = lum(off, C.project([0.017, 0.067, 0.12]));
      assert.ok(face < card * 0.35, `${look}: polymer face ${face} vs card ${card}`);
      assert.ok(rimOn > rimOff * 1.4 && rimOn > face * 3, `${look}: rim ${rimOn} (without edge_highlight ${rimOff}), face ${face}`);
      if (EV) fs.writeFileSync(path.join(EV, `item8-dark-bars-${look}.png`), encodePNG(on.width, on.height, on.data));
    }
  });
});
import { encodePNG } from '../src/png.js';

test('item 3 / 9: a three.js turntable hides the mat; a stored presentation with set:false draws no set, a stored "void" set is kept', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    matModel(e);
    const t = await e.run('model_preview', { name: 'mk', renderer: 'three', look: 'showroom', set: false, views: 'turntable', hide: ['mat'], size: 160 });
    assert.equal(redPx(decodePNG(Buffer.from(t.image))), 0);
    assert.match(t.shown, /hidden/);
    if (EV) fs.writeFileSync(path.join(EV, 'item3-turntable-hide-mat.png'), Buffer.from(t.image));
    e.run('model_update', { name: 'mk', presentation: { look: 'showroom', set: false } });
    const p = await e.run('model_preview', { name: 'mk', renderer: 'three', views: [MCAM], size: [240, 150] });
    assert.equal(p.set, undefined, `no set drawn: ${p.set}`);
    e.run('model_update', { name: 'mk', presentation: { look: 'showroom', set: 'void' } });
    const p2 = await e.run('model_preview', { name: 'mk', renderer: 'three', views: [MCAM], size: [240, 150] });
    assert.match(String(p2.set), /^void/, 'the stored void set, not the studio floor of the look');
  });
});
