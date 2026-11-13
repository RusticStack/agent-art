// Y3 items 5 and 6: geometry replies (prism direction, skin drawing errors at once, face ids in any case, shared
// wear lines) and decals clipped to their face. Neutral made-up shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { camOf } from '../src/model/formcam.js';
import { buildForm, formMesh } from '../src/model/form.js';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelops.js';
import { decodePNG } from '../src/png.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y3r-'));
const stored = (e, name) => JSON.parse(JSON.stringify(modelDefs(e).get(name).blueprint.form));
const TCAM = { pos: [3.2, 3, 5], look: [0, 0.4, 0], fov: 40, size: [800, 600] };
const tpx = (X) => camOf(TCAM).project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
function box(p, lo, hi, extra = {}) {
  const pts = {}, c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  c.forEach((q, i) => { pts[`${p}${i}`] = q.map((t, k) => (t ? hi[k] : lo[k])); });
  const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]].map((f) => f.map((i) => `${p}${i}`));
  return { points: pts, mass: { id: p, faces: F, ...extra } };
}

test('item 5: a prism says which way its depth went; dir by name and both:true are accepted', () => {
  const e = new Engine({ home: tmp() });
  // a loop wound so that its normal points up: depth extrudes upward
  const points = { p0: [0, 1, 0], p1: [0, 1, 1], p2: [1, 1, 1], p3: [1, 1, 0] };
  const r = e.run('model_form', { name: 'p', form: { points, masses: [{ id: 'slab', prism: { loop: ['p0', 'p1', 'p2', 'p3'], depth: 0.3 } }] } });
  assert.deepEqual(r.masses[0].extruded, ['prism0: 0.3 m along [0, 1, 0] (up)']);
  const ys = (name) => { const b = buildForm(stored(e, name)); return b.masses[0].polys.flatMap((p) => p.ids.map((id) => b.P.get(id)[1])); };
  assert.equal(Math.max(...ys('p')), 1.3);
  const d = e.run('model_form', { name: 'd', form: { points, masses: [{ id: 'slab', prism: { loop: ['p0', 'p1', 'p2', 'p3'], depth: 0.3, dir: 'down' } }] } });
  assert.deepEqual(d.masses[0].extruded, ['prism0: 0.3 m along [0, -1, 0] (down)']);
  assert.equal(Math.min(...ys('d')), 0.7);
  assert.equal(Math.max(...ys('d')), 1);
  const b = e.run('model_form', { name: 'b', form: { points, masses: [{ id: 'slab', prism: { loop: ['p0', 'p1', 'p2', 'p3'], depth: 0.3, both: true } }] } });
  assert.match(b.masses[0].extruded[0], /^prism0: 0\.3 m half to each side along \[0, 1, 0\]/);
  assert.deepEqual([Math.min(...ys('b')), Math.max(...ys('b'))], [0.85, 1.15]);
  assert.equal(b.masses[0].closed, true);
  assert.throws(() => e.run('model_form', { name: 'x', form: { points, masses: [{ id: 'slab', prism: { loop: ['p0', 'p1', 'p2', 'p3'], depth: 0.3, dir: 'sideways' } }] } }), /dir must be \[x,y,z\] or one of up, down, \+x/);
});

test('item 5: camera-drawn skin regions off their mass are reported all at once, each with the mass the pixel is on', () => {
  const e = new Engine({ home: tmp() });
  const A = box('aa', [-1, 0, -1], [0, 1, 1]), B = box('bb', [0.4, 0, -1], [1.4, 0.6, 1]);
  e.run('model_form', { name: 's', form: { points: { ...A.points, ...B.points }, masses: [A.mass, B.mass], cameras: { ref: { ...TCAM } } } });
  const onA = [[-0.8, 1, -0.5], [-0.3, 1, -0.5], [-0.3, 1, 0.5], [-0.8, 1, 0.5]].map(tpx), onB = [[0.6, 0.6, -0.5], [1.2, 0.6, -0.5], [1.2, 0.6, 0.5], [0.6, 0.6, 0.5]].map(tpx);
  let msg = '';
  try {
    e.run('model_form', { name: 's', patch: { masses: {
      aa: { detail: [{ skin: { cam: 'ref', pts: onB }, op: 'cut' }, { skin: { cam: 'ref', pts: [onA[0], onA[1], [5, 5]] }, op: 'cut' }] },
      bb: { detail: [{ skin: { cam: 'ref', pts: [onB[0], onB[1], onA[2]] }, op: 'cut' }] } } } });
  } catch (err) { msg = err.message; }
  assert.match(msg, /5 points are on no face of their mass/);
  assert.match(msg, /mass "aa" detail\[0\] pts\[0\] \[[\d., ]+\]: that pixel is on mass "bb" \(face bb\.f\d\)/);
  assert.match(msg, /mass "aa" detail\[1\] pts\[2\] \[5,5\]: that pixel is on no mass/);
  assert.match(msg, /mass "bb" detail\[0\] pts\[2\] \[[\d., ]+\]: that pixel is on mass "aa"/);
});

test('item 5: a face id is found in any case and echoed in the stored form', () => {
  const e = new Engine({ home: tmp() });
  const A = box('scr', [-1, 0, -1], [1, 1, 1]);
  A.mass.id = 'ScR';
  A.mass.faces[3] = { id: 'scrB_top', pts: A.mass.faces[3] };
  const r = e.run('model_form', { name: 'c', form: { points: A.points, masses: [{ ...A.mass, decals: [{ face: 'scrb_TOP', text: 'AB', size: [0.6, 0.2] }], detail: [{ skin: 'SCRB_top', op: 'cut', inset: 0.3 }] }] } });
  assert.deepEqual(r.ids_lowered, ['ScR -> scr']);
  const m = r.masses[0];
  assert.equal(m.detail.decals, 1);
  assert.deepEqual(m.skin, ['scrB_top: cut placed 1 of 1'], 'the reply names the face as stored');
  // a face patched by its id in another case
  const p = e.run('model_form', { name: 'c', patch: { faces: { 'SCRB_TOP': { material: { color: '#aa3322' } } } } });
  assert.ok(JSON.stringify(p.changed).includes('scrB_top'), JSON.stringify(p.changed));
  assert.equal(stored(e, 'c').masses[0].faces[3].material.color, '#aa3322');
});

test('item 5: use-copies with the same wear_drawn line say it once with the ids', () => {
  const e = new Engine({ home: tmp() });
  const points = { o: [0, 0, 0] };
  const defs = { key: { points: { k0: [0, 0, 0], k1: [0.1, 0, 0], k2: [0.1, 0, 0.1], k3: [0, 0, 0.1] }, masses: [{ id: 'cap', prism: { loop: ['k0', 'k3', 'k2', 'k1'], depth: 0.05 }, material: { lib: 'satin_white', grime: 0.6, scuffs: 0.3 } }] } };
  const masses = Array.from({ length: 6 }, (_, i) => ({ use: 'key', id: `k${i}`, at: [i * 0.2, 0, 0] }));
  const r = e.run('model_form', { name: 'u', form: { points, defs, masses } });
  assert.equal(r.wear_drawn_shared.length, 1, JSON.stringify(r).slice(0, 600));
  assert.equal(r.wear_drawn_shared[0].masses.length, 6);
  assert.ok(r.masses.every((m) => m.wear_drawn === undefined));
  const full = e.run('model_form', { name: 'u', patch: { points: { o: [0, 0, 0.001] } }, reply: 'full' });
  assert.ok(full.masses.every((m) => typeof m.wear_drawn === 'string'), 'reply:"full" keeps every line');
});

// ---- item 6: decals are clipped to their face -----------------------------------------------------------------------
/** A slab whose top is split in two faces: an L-shaped face "ell" and the square "rest" in its inner corner. */
function ellSlab(decal) {
  const top = { e0: [0, 1, 0], e1: [2, 1, 0], e2: [2, 1, 1], e3: [1, 1, 1], e4: [1, 1, 2], e5: [0, 1, 2], r2: [2, 1, 2] };
  const bot = { g0: [0, 0, 0], g1: [2, 0, 0], g2: [2, 0, 2], g3: [0, 0, 2] };
  const faces = [{ id: "ell", pts: ["e0", "e5", "e4", "e3", "e2", "e1"] }, { id: "rest", pts: ["e3", "e4", "r2", "e2"] }, ["g0", "g1", "g2", "g3"],
    ["g0", "e0", "e1", "g1"], ["g1", "e1", "e2", "r2", "g2"], ["g2", "r2", "e4", "e5", "g3"], ["g3", "e5", "e0", "g0"]];
  return { points: { ...top, ...bot }, masses: [{ id: "slab", faces, decals: [decal] }] };
}
const ctx6 = { tex: (r) => ({ key: String(r), width: 64, height: 64 }) };
function decalTris(form) {
  const m = formMesh(buildForm(form), {}, ctx6), T = [];
  for (const g of m.groups.values()) if (g.tex && g.tex.decal) for (let i = 0; i < g.idx.length; i += 3) T.push([0, 1, 2].map((j) => [g.pos[g.idx[i + j] * 3], g.pos[g.idx[i + j] * 3 + 1], g.pos[g.idx[i + j] * 3 + 2]]));
  const k = m.groups.size ? Math.max(...[...m.groups.values()].flatMap((g) => Array.from(g.pos).map(Math.abs))) / 2 : 1;   // units per metre: the slab is 2 m
  return T.map((t) => t.map((p) => p.map((v) => v / k)));
}
const triArea = (t) => Math.abs((t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[2][0] - t[0][0]) * (t[1][2] - t[0][2])) / 2;
test("item 6: a fill sized to the bounding box of an L-shaped face stays on that face (was drawn across the neighbour); clip:false opts out", () => {
  const fill = { face: "ell", size: [2, 2], marks: [{ pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]], pattern: "hazard" }] };
  const T = decalTris(ellSlab(fill));
  const area = T.reduce((s, t) => s + triArea(t), 0);
  assert.ok(Math.abs(area - 3) < 1e-6, "the decal covers the L (3 m2), not its 4 m2 box: " + area);
  for (const t of T) { const c = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3]; assert.ok(!(c[0] > 1 && c[1] > 1), "no decal triangle on the neighbouring face: " + c); }
  const open = decalTris(ellSlab({ ...fill, clip: false }));
  assert.equal(open.length, 2);
  assert.ok(Math.abs(open.reduce((s, t) => s + triArea(t), 0) - 4) < 1e-6);
  // a decal inside its face is the same single quad as before
  assert.equal(decalTris(ellSlab({ face: "ell", size: [0.6, 0.3], offset: [-0.5, -0.5], text: "AB" })).length, 2);
  // the reply says what was cut
  const e = new Engine({ home: tmp() });
  const r = e.run("model_form", { name: "ell", form: ellSlab(fill) });
  assert.match(r.masses[0].decals_clipped[0], /^decals\[0\] on ell: 25 % is outside the face and cut off \(size \/ offset fit it; clip:false keeps the whole rectangle\)$/);
});
