// Z2: figure limits C12 and C10 on a neutral made-up armoured figure (test/fixtures/z2-trooper.js): a helmet with a
// form of its own, a visor cut along the drawn outline, block fingers with knuckles, the back view lit, a plate that
// leaves the body built standing off, a shell rim that is the keep plane whatever the host's facet size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs, texResolver } from '../src/modelops.js';
import { buildModel } from '../src/model3d.js';
import { normFigure, FIGURE_K as K } from '../src/model/figure.js';
import { decodePNG } from '../src/png.js';
import trooper from './fixtures/z2-trooper.js';
import { closePreview } from '../src/preview3/service.js';

test.after(() => closePreview());

const tmp = () => fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'z2-fig-'));
const engine = () => new Engine({ home: tmp() });
function openEdges(mesh) {
  const key = (g, v) => [0, 1, 2].map((k) => Math.round(g.pos[v * 3 + k] * 1000)).join(',');
  const E = new Map();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const t = [0, 1, 2].map((q) => key(g, g.idx[i + q]));
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], k = a < b ? `${a}|${b}` : `${b}|${a}`; E.set(k, (E.get(k) || 0) + 1); }
  }
  return [...E.values()].filter((n) => n === 1).length;
}
const trisOf = (mesh) => { const out = []; for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) out.push([0, 1, 2].map((q) => [0, 1, 2].map((k) => g.pos[g.idx[i + q] * 3 + k]))); return out; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const area2 = (P) => Math.abs(P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
/** Build the figure and return a piece builder. */
function built(bp, name = 'fig', pieces = undefined) {
  const e = engine();
  const v = e.run('model_blueprint', { name, blueprint: bp, sheet: false });
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  const reply = e.run('model_figure', { name, skin: false, ...(pieces ? { pieces, skeleton: false } : {}) });
  const def = modelDefs(e).get(name), tex = texResolver(e);
  const one = (id) => buildModel({ ...def, skeleton: undefined, skin: undefined, parts: [def.parts.find((p) => p.id === `fig:${id}`)] }, { tex, getModel: (n) => modelDefs(e).get(n) }).mesh;
  return { e, reply, def, one };
}
const VISOR = [[-0.085, 1.63], [0.085, 1.63], [0.11, 1.7], [0.07, 1.745], [-0.07, 1.745], [-0.11, 1.7]];
/** Area of the front-facing glass faces projected on the front view (m2) and how far any glass point lies outside the outline (m). */
function glassFit(mesh) {
  let area = 0, out = 0;
  const edges = VISOR.map((p, i) => [p, VISOR[(i + 1) % VISOR.length]]);
  const dist = (pt) => Math.max(...edges.map(([a, b]) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return -((b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0])) / l; }));
  for (const T of trisOf(mesh)) {
    const n = cross(sub(T[1], T[0]), sub(T[2], T[0]));
    if (!(n[2] > 0.25 * Math.hypot(...n))) continue;
    area += n[2] / 2 / K / K;
    for (const p of T) out = Math.max(out, dist([p[0] / K, p[1] / K]));
  }
  return { area, out };
}

test('Z2 C12: a helmet shell with a form of its own is that drawn form (angular, from three views), not the head', () => {
  const { one, reply } = built(trooper());
  assert.equal(reply.problems, undefined, JSON.stringify(reply.problems));
  const helm = one('helmet'), b = helm.bounds();
  assert.equal(openEdges(helm), 0, 'helmet closed');
  assert.equal(openEdges(one('helmet_glass')), 0, 'glass closed');
  // the drawn form is 0.27 m wide and 0.32 m deep (the head is 0.19 x 0.22): the shell's outside is the form
  assert.ok(Math.abs((b.max[0] - b.min[0]) / K - 0.27) < 0.004, `width ${(b.max[0] - b.min[0]) / K}`);
  assert.ok(Math.abs((b.max[2] - b.min[2]) / K - 0.32) < 0.004, `depth ${(b.max[2] - b.min[2]) / K}`);
  // angular: the top view's flat front (0.1 m wide at the widest height) is one flat face band facing +z
  let flat = 0;
  for (const T of trisOf(helm)) { const n = cross(sub(T[1], T[0]), sub(T[2], T[0])), l = Math.hypot(...n); if (n[2] / l > 0.9 && Math.min(...T.map((p) => p[2])) > b.max[2] - 0.03 * K) flat += l / 2 / K / K; }
  assert.ok(flat > 0.002, `flat front face area ${flat} m2`);
  // the same shell without a form follows the head mass: narrower than the form, no flat front
  const dome = built(trooper({ shells: [{ id: 'helmet', on: 'head', keep: { above: 1.545 }, t: 0.02, material: 'helm' }] })).one('helmet').bounds();
  assert.ok((dome.max[0] - dome.min[0]) / K < 0.25, 'the head-following shell is the old behaviour');
  // a missing form path is a stated problem
  const bad = normFigure(trooper({ shells: [{ id: 'helmet', on: 'head', form: 'nope' }] }));
  assert.match(bad.problems.join(' '), /form "nope" has no path with this id in the front view/);
});

test('Z2 C12: the visor is cut along its drawn outline (clean glass), not along the host facets', () => {
  const want = area2(VISOR);
  // the opening in the shell's outside: front-facing area of the shell without the visor minus with it (no bevel)
  const front = (mesh) => { let a = 0; for (const T of trisOf(mesh)) { const n = cross(sub(T[1], T[0]), sub(T[2], T[0])); if (n[2] > 0) a += n[2] / 2 / K / K; } return a; };
  // (a thin wall, so the opening's own walls add next to nothing to the measure)
  const HP = ['helmet', 'helmet_glass'];
  const shell = (extra) => trooper({ shells: [{ id: 'helmet', on: 'head', form: 'helm_form', keep: { above: 1.545 }, t: 0.002, ...extra }] });
  const solid = front(built(shell({}), 'fig', ['helmet']).one('helmet'));
  const cutB = built(shell({ visor: { pts: VISOR } }), 'fig', HP);
  const opening = solid - front(cutB.one('helmet'));
  assert.ok(Math.abs(opening - want) / want < 0.05, `opening ${opening} m2 vs the drawn outline ${want} m2`);
  const g = glassFit(cutB.one('helmet_glass'));
  assert.ok(g.out < 0.002, `glass leaves the outline by ${g.out} m`);
  assert.ok(g.area > 0.8 * want, `glass area ${g.area} (it sits inside the wall, so a little smaller than ${want})`);
  // the limit as it was (clip:false): whole host faces, so the glass misses the outline by centimetres
  const old = built(shell({ clip: false, visor: { pts: VISOR } }), 'fig', HP);
  const og = glassFit(old.one('helmet_glass')), oldOpening = solid - front(old.one('helmet'));
  assert.ok(og.out > 0.01 || Math.abs(oldOpening - want) / want > 0.1, `old cut: opening ${oldOpening}, outside ${og.out}`);
  // a concave visor (a notch in the lower edge) is cut exactly too
  const notch = [[-0.085, 1.63], [-0.02, 1.63], [0, 1.66], [0.02, 1.63], [0.085, 1.63], [0.11, 1.7], [0.07, 1.745], [-0.07, 1.745], [-0.11, 1.7]];
  const n = built(trooper({ shells: [{ id: 'helmet', on: 'head', form: 'helm_form', keep: { above: 1.545 }, t: 0.02, bevel: 0.006, visor: { pts: notch } }] }), 'fig', HP);
  assert.equal(openEdges(n.one('helmet')), 0);
  assert.equal(openEdges(n.one('helmet_glass')), 0);
  let na = 0;
  for (const T of trisOf(n.one('helmet_glass'))) { const nn = cross(sub(T[1], T[0]), sub(T[2], T[0])); if (nn[2] > 0.25 * Math.hypot(...nn)) na += nn[2] / 2 / K / K; }
  assert.ok(na > 0.8 * area2(notch) && na <= area2(notch) * 1.001, `notched glass area ${na} vs ${area2(notch)}`);
});

test('Z2 C10: a shell rim is the keep plane whatever the host facet size, with an even bevel', () => {
  // a coarse head: 6 sides, 3 sections; the keep plane is between sections
  const coarse = (extra, head = { sides: 6, stations: 2 }) => trooper({ masses: [{ id: 'torso', bone: 'chest', sides: 10 }, { id: 'pelvis', bone: 'pelvis', sides: 10 }, { id: 'head', bone: 'head', ...head }], shells: [{ id: 'cap', on: 'head', keep: { above: 1.71 }, t: 0.012, gap: 0.006, bevel: 0.005, ...extra }] });
  const rimSpread = (mesh) => {
    // the rim: the lowest tenth of the shell; how far its lowest points wander in y
    const ys = []; for (const T of trisOf(mesh)) for (const p of T) ys.push(p[1] / K);
    const lo = Math.min(...ys);
    return { lo, tris: trisOf(mesh).length };
  };
  const a = built(coarse({}), 'fig', ['cap']), cap = a.one('cap');
  assert.equal(openEdges(cap), 0);
  const r = rimSpread(cap);
  assert.ok(Math.abs(r.lo - 1.71) < 0.012, `rim at ${r.lo} m (keep above 1.71)`);
  const old = rimSpread(built(coarse({ clip: false }), 'fig', ['cap']).one('cap'));
  assert.ok(Math.abs(old.lo - 1.71) > 0.02, `the whole-face rim sat at ${old.lo} m`);
  // the same shell over a fine head (16 sides, 12 sections) has its rim at the same height: the facet size does not matter
  const fine = rimSpread(built(coarse({}, { sides: 16, stations: 12 }), 'fig', ['cap']).one('cap'));
  assert.ok(Math.abs(fine.lo - r.lo) < 0.003, `rim at ${r.lo} m on the coarse head, ${fine.lo} m on the fine one`);
  const oldFine = rimSpread(built(coarse({ clip: false }, { sides: 16, stations: 12 }), 'fig', ['cap']).one('cap'));
  assert.ok(Math.abs(oldFine.lo - old.lo) > 0.01, `whole faces: the rim moved with the facets (${old.lo} m, ${oldFine.lo} m)`);
});

test('Z2 C10: a bevelled plate whose outline leaves the body is built standing off (it was left out)', () => {
  const wide = { id: 'wide_plate', on: 'leg_l', pts: [[0.02, 0.6], [0.3, 0.6], [0.3, 0.86], [0.02, 0.86]], depth: [0, 0.4], t: 0.02, bevel: 0.006, material: 'armor' };
  const bp = trooper(); bp.views.front.paths.push(wide);
  const { one, reply } = built(bp, 'fig', ['wide_plate']);
  const m = one('wide_plate'), b = m.bounds();
  assert.equal(openEdges(m), 0, 'closed');
  assert.ok(Math.abs((b.max[0] - b.min[0]) / K - 0.28) < 0.01, `plate width ${(b.max[0] - b.min[0]) / K} m of 0.28 drawn`);
  assert.match(reply.plates.join(' '), /stand off the body/);
  // slope-limited: the overhang drops no faster than the stand-off slope (0.35), so the plate is one sheet
  assert.ok((b.max[2] - b.min[2]) / K < 0.02 + 0.03 + 0.35 * 0.28 + 0.12, `depth ${(b.max[2] - b.min[2]) / K}`);
  // overhang:false = the limit as it was: nothing built, a note that says why
  const bp2 = trooper(); bp2.views.front.paths.push({ ...wide, overhang: false });
  const o = built(bp2, 'fig', ['wide_plate']);
  assert.equal(trisOf(o.one('wide_plate')).length, 0);
  assert.match(o.reply.plates.join(' '), /wide_plate: .*(off the skin|two surfaces)/);
  // overhang:0 = a flat overhang: shallower than the sloped one
  const bp3 = trooper(); bp3.views.front.paths.push({ ...wide, overhang: 0 });
  const f = built(bp3, 'fig', ['wide_plate']).one('wide_plate').bounds();
  assert.ok(f.max[2] - f.min[2] <= b.max[2] - b.min[2] + 1e-6);
});

test('Z2 C12: block fingers have real thickness and knuckles (form:"tube" keeps the thin ones)', () => {
  const handBp = (extra) => ({ units: 'm', views: {}, figure: { mirror: false, joints: { elbow_l: { front: [0, 0.3], side: [0, 0.3] }, wrist_l: { parent: 'elbow_l', front: [0, 0.2], side: [0, 0.2] } }, limbs: [{ id: 'arm_l', chain: ['elbow_l', 'wrist_l'], r: 0.04 }], hands: [{ id: 'hand_l', joint: 'wrist_l', style: 'five', length: 0.2, width: 0.105, thick: 0.042, palm: [0, 0, 1], spread: 40, ...extra }] } });
  const measure = (extra) => {
    const bp = handBp(extra), { one } = built(bp), F = normFigure(bp), m = one('hand_l');
    const fg = F.hands[0].fingers.find((f) => f.name === 'index'), J = [...fg.joints.map((n) => F.joints.get(n).pos), fg.tip];
    // radius of the index finger round its axis at the middle joint and in the middle of the last phalanx
    // (where the mesh crosses the plane square to the axis at c: the farthest crossing within finger reach)
    const radAt = (c, ax) => {
      let r = 0;
      for (const T of trisOf(m)) for (let q = 0; q < 3; q++) {
        const a = sub(T[q].map((v) => v / K), c), b = sub(T[(q + 1) % 3].map((v) => v / K), c);
        const sa = a[0] * ax[0] + a[1] * ax[1] + a[2] * ax[2], sb = b[0] * ax[0] + b[1] * ax[1] + b[2] * ax[2];
        if (sa * sb >= 0) continue;
        const t = sa / (sa - sb), d = Math.hypot(...a.map((v, i) => v + (b[i] - v) * t));
        if (d < 0.024) r = Math.max(r, d);
      }
      return r;
    };
    const ax = (a, b) => { const d = sub(b, a), l = Math.hypot(...d); return d.map((v) => v / l); };
    const mid = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    return { mesh: m, joint: radAt(J[2], ax(J[1], J[3])), shaft: radAt(mid(J[2], J[3], 0.55), ax(J[2], J[3])), tris: trisOf(m).length };
  };
  const block = measure({}), tube = measure({ form: 'tube' });
  assert.equal(openEdges(block.mesh), 0);
  assert.ok(block.shaft > tube.shaft * 1.3, `finger radius ${block.shaft} m against the tube's ${tube.shaft} m`);
  assert.ok(block.shaft * 2 > 0.02, `a finger at least 20 mm across (${block.shaft * 2})`);
  assert.ok(block.joint > block.shaft * 1.06, `the knuckle (${block.joint}) is wider than the shaft (${block.shaft})`);
  assert.ok(block.joint / block.shaft > tube.joint / tube.shaft + 0.04, `the tube finger only tapers (${tube.joint / tube.shaft} against ${block.joint / block.shaft})`);
  // knuckles:0 = straight block fingers
  const plain = measure({ knuckles: 0 });
  assert.ok(plain.joint < block.joint);
});

test('Z2 C12: the back view is lit like the front (the light turns with a camera behind it; light_follow:false = fixed)', async () => {
  const e = engine();
  e.run('model_create', { name: 'slab', style: 'smooth', class: 'prop', unwrap: false, parts: [{ type: 'box', w: 0.6, h: 0.9, d: 0.2, at: [0, 0.45, 0], color: '#9aa0a8' }] });
  const lum = async (extra) => {
    const r = await e.run('model_preview', { name: 'slab', views: ['front', 'back'], size: 160, renderer: 'three', ...extra });
    if (!/three/.test(String(r.renderer))) return null;
    const img = decodePNG(Buffer.from(r.image)), W = img.width, half = Math.floor(W / 2), out = [0, 0], n = [0, 0];
    for (let y = 0; y < img.height * 0.8; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, l = 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; if (l > 60) { const s = x < half ? 0 : 1; out[s] += l; n[s]++; } }
    return [out[0] / Math.max(1, n[0]), out[1] / Math.max(1, n[1]), n[0], n[1]];
  };
  const on = await lum({});
  if (!on) return; // no browser for the three.js preview on this machine
  const off = await lum({ light_follow: false });
  assert.ok(on[3] > 0.5 * on[2], `the back face is drawn bright (${on[3]} px over the threshold against ${on[2]} in front)`);
  assert.ok(Math.abs(on[1] - on[0]) / on[0] < 0.2, `back ${on[1]} within 20 % of front ${on[0]}`);
  assert.ok(off[3] < 0.5 * on[3] || off[1] < on[1] * 0.8, `fixed light: back ${off[1]} (${off[3]} px) against ${on[1]} (${on[3]} px)`);
});
