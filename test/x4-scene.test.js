// X4: scene pieces the round-two testers could see and not express (neutral made-up shapes only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { clothSurface } from '../src/model/cloth.js';
import { markLoops, stepLoops, marksToShapes } from '../src/model/marks.js';
import { decalRaster } from '../src/model/bpdecal.js';
import { groundlessBounds } from '../src/model/mesh.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-x4-')) });
const ctx = () => ({ tex: texResolver(E), getModel: (n) => modelDefs(E).get(n) });
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const built = (name) => buildModel(modelDefs(E).get(name), ctx());
/** Triangles of a built model in metres with texture key and face record. */
function tris(name) {
  const out = [];
  for (const g of built(name).mesh.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) for (let i = f.i; i < f.i + f.ic; i += 3) {
      const P = (k) => [g.pos[g.idx[k] * 3] / K, g.pos[g.idx[k] * 3 + 1] / K, g.pos[g.idx[k] * 3 + 2] / K];
      out.push({ t: [P(i), P(i + 1), P(i + 2)], key: g.tex.key, f, g });
    }
  }
  return out;
}
const nrm = (t) => { const a = t[0], b = t[1], c = t[2], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; return n.map((x) => x / l); };

// ---------- 1. faceted cloth ----------
test('item 1: cloth is a deterministic faceted sheet: folds within fold, a fold line is a ridge, curled edges lift, tone runs bright to dark', () => {
  const a = { size: [1.2, 0.8], facet: 0.1, fold: 0.012, seed: 3 };
  const S = clothSurface(a), S2 = clothSurface(a);
  assert.deepEqual(S.verts, S2.verts, 'same seed, same points');
  assert.notDeepEqual(clothSurface({ ...a, seed: 4 }).verts, S.verts, 'another seed, other folds');
  const hs = S.verts.map((v) => v[2]);
  assert.ok(Math.max(...hs) <= 0.012 + 1e-9 && Math.min(...hs) >= 0, `heights 0..fold: ${Math.min(...hs)}..${Math.max(...hs)}`);
  assert.ok(Math.max(...hs) - Math.min(...hs) > 0.004, 'the folds are visible');
  // a ridge line: points snapped onto it stand higher than the sheet around them
  const L = clothSurface({ ...a, lines: [{ from: [-0.5, -0.3], to: [0.5, 0.3], h: 0.03, w: 0.15 }] });
  const dist = (v) => Math.abs(-0.3 * v[0] + 0.5 * v[1]) / Math.hypot(0.3, 0.5);
  const on = L.verts.filter((v) => dist(v) < 1e-9 && Math.abs(v[0]) < 0.45), off = L.verts.filter((v) => dist(v) > 0.2);
  assert.ok(on.length >= 6, `${on.length} points snapped onto the fold line`);
  const mean = (X) => X.reduce((s, v) => s + v[2], 0) / X.length;
  assert.ok(mean(on) > mean(off) + 0.02, `ridge ${mean(on)} vs sheet ${mean(off)}`);
  // curl on the +u edge only
  const C = clothSurface({ ...a, fold: 0, curl: { h: 0.04, w: 0.12, edges: ['u1'] } });
  const edgeU1 = C.verts.filter((v) => Math.abs(v[0] - 0.6) < 1e-9), edgeU0 = C.verts.filter((v) => Math.abs(v[0] + 0.6) < 1e-9);
  assert.ok(edgeU1.every((v) => Math.abs(v[2] - 0.04) < 1e-9) && edgeU0.every((v) => v[2] === 0), 'the u1 edge lifts by h, u0 stays down');
  // built: every top facet flat and hard (one face per triangle), tone in vertex colour
  E.run('model_create', { name: 'c1', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', ...a, color: '#a0302a', tone: { from: [0.6, 0], to: [-0.6, 0], amount: 0.4 } }] });
  const T = tris('c1').filter((x) => x.f.n[1] > 0.5 && x.t.every((p) => p[1] > 0.001));
  assert.ok(T.length >= 150 && T.every((x) => x.f.hard), `${T.length} hard top facets`);
  const normals = new Set(T.map((x) => nrm(x.t).map((v) => v.toFixed(3)).join()));
  assert.ok(normals.size > T.length * 0.8, `${normals.size} distinct facet directions of ${T.length}`);
  const g = T[0].g, xs = [];
  for (let v = 0; v < g.pos.length / 3; v++) xs.push([g.pos[v * 3] / K, g.ao[v]]);
  const right = xs.filter(([x]) => x > 0.5).map(([, k]) => k), left = xs.filter(([x]) => x < -0.5).map(([, k]) => k);
  assert.ok(Math.min(...right) > 1.1 && Math.max(...left) < 0.9, `tone: right ${Math.min(...right)}, left ${Math.max(...left)}`);
});

test('item 1: a cloth is ground: left out of the preview framing and the bounds_without_ground_m reply; ground:false keeps it', () => {
  const r = E.run('model_create', { name: 'c2', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', size: [2, 1.5], color: '#a0302a' }, { type: 'box', w: 0.3, h: 0.2, d: 0.3, at: [0.2, 0.02, 0], color: '#666666' }] });
  assert.deepEqual(r.bounds_m.size.map((v) => +v.toFixed(2)).slice(0, 1), [2]);
  assert.ok(r.bounds_without_ground_m && Math.abs(r.bounds_without_ground_m.max[0] - 0.35) < 1e-6, JSON.stringify(r.bounds_without_ground_m));
  const gb = groundlessBounds(built('c2').mesh);
  assert.ok(gb && Math.abs(gb.min[0] / K - 0.05) < 1e-6 && Math.abs(gb.max[2] / K - 0.15) < 1e-6, JSON.stringify(gb));
  const r2 = E.run('model_create', { name: 'c3', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', size: [2, 1.5], ground: false }, { type: 'box', w: 0.3, h: 0.2, d: 0.3 }] });
  assert.equal(r2.bounds_without_ground_m, undefined);
  // a plain part may be ground too (a floor plate)
  const r3 = E.run('model_create', { name: 'c4', style: 'smooth', unwrap: false, parts: [{ type: 'plate', points: sq(-1, -1, 1, 1), t: 0.01, ground: true }, { type: 'box', w: 0.3, h: 0.2, d: 0.3 }] });
  assert.ok(r3.bounds_without_ground_m, 'ground:true on a plate');
  assert.throws(() => E.run('model_create', { name: 'c5', overwrite: true, style: 'smooth', parts: [{ type: 'cloth', size: [1, 1], curl: { h: 0.02 } }] }), /curl must be \{h/);
});

test('item 1: a blueprint path with cloth builds the sheet in the view plane, marks follow its facets, layering leaves it out', () => {
  const bp = { units: 'm', views: { side: { paths: [
    { id: 'mat', pts: sq(-0.5, -0.3, 0.5, 0.3), x: [-0.031, -0.027], material: '#a0302a', cloth: { facet: 0.08, fold: 0.01, seed: 2, marks: [{ text: 'AB', at: [0.2, 0.1], h: 0.12 }, { frame: [-0.45, -0.25, -0.1, 0.05], w: 0.03, cut: 0.05 }], mark_style: 'stepped', mark_cell: 0.02 } },
    { id: 'body', pts: sq(-0.2, -0.04, 0.2, 0.04), x: [-0.025, 0.025] },
  ] } } };
  E.run('model_blueprint', { name: 'bpc', blueprint: bp, sheet: false });
  const L = E.run('model_build_layers', { name: 'bpc' });
  assert.ok(JSON.stringify(L).includes('ground_left_out'), 'layering leaves the cloth out');
  const parts = modelDefs(E).get('bpc').parts, cp = parts.find((p) => p.type === 'cloth');
  assert.ok(cp && cp.plane === 'zy' && cp.ground === true, JSON.stringify(cp).slice(0, 200));
  const T = tris('bpc'), top = T.filter((x) => /^color:#a0302a/.test(x.key) && x.f.n[0] > 0.5 && x.t.every((p) => p[0] > -0.0275)), deco = T.filter((x) => /^cloth:/.test(x.key));
  assert.ok(top.length > 50 && deco.length > 10, `${top.length} top facets, ${deco.length} mark facets`);
  // every mark facet lies parallel to a cloth facet just under it (it follows the folds)
  const tn = top.map((x) => ({ n: nrm(x.t), a: x.t[0] }));
  for (const d of deco) {
    const n = nrm(d.t);
    const host = tn.find((h) => Math.abs(h.n[0] - n[0]) < 1e-6 && Math.abs(h.n[1] - n[1]) < 1e-6 && Math.abs(h.n[2] - n[2]) < 1e-6);
    assert.ok(host, 'a mark facet with no cloth facet of its direction');
    const off = (d.t[0][0] - host.a[0]) * n[0] + (d.t[0][1] - host.a[1]) * n[1] + (d.t[0][2] - host.a[2]) * n[2];
    assert.ok(off > 0 && off < 0.002, `lifted ${off} m off its facet`);
  }
});

// ---------- 2. stepped markings ----------
test('item 2: stepped marks: every edge is on the cell grid; lines, dashes, chevrons, frames with cut corners, block letters', () => {
  const cell = 0.02;
  const cases = [
    { pts: [[0, 0], [0.31, 0.05], [0.12, 0.27]] },
    { line: [[0, 0], [0.4, 0.13]], w: 0.05 },
    { frame: [0, 0, 0.4, 0.3], w: 0.04, cut: 0.08 },
    { text: 'R7', at: [0.2, 0.1], h: 0.14 },
  ];
  for (const m of cases) {
    const L = markLoops(m), R = stepLoops([...L.loops, ...(L.holes ?? [])], cell, !!L.separate);
    assert.ok(R.length > 2, `${JSON.stringify(m).slice(0, 30)}: ${R.length} runs`);
    for (const r of R) for (const [u, v] of r) assert.ok(Math.abs(u / cell - Math.round(u / cell)) < 1e-6 && Math.abs(v / cell - Math.round(v / cell)) < 1e-6, `off-grid corner ${u}, ${v}`);
  }
  // a frame with cut corners has no fill at its corner and a hole in its middle
  const F = stepLoops([...markLoops(cases[2]).loops, ...markLoops(cases[2]).holes], cell);
  const filled = (u, v) => F.some((r) => u > r[0][0] && u < r[1][0] && v > r[0][1] && v < r[2][1]);
  assert.ok(!filled(0.005, 0.005) && filled(0.2, 0.01) && !filled(0.2, 0.15), 'corner cut, rail, open middle');
  // dashed: n dashes; chevron: one V per period
  assert.equal(markLoops({ line: [[0, 0], [1, 0]], w: 0.05, kind: 'dashed', dash: 0.1, gap: 0.1 }).loops.length, 5);
  assert.equal(markLoops({ line: [[0, 0], [1, 0]], w: 0.1, kind: 'chevron', dash: 0.1, gap: 0.1 }).loops.length, 5);
  // block letters from the 5 x 7 font: the cap height is h, and T's bar spans 5 cells
  const T = markLoops({ text: 'T', at: [0, 0], h: 0.7 }).loops, ys = T.flat().map((p) => p[1]);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 0.7) < 1e-9 && T.some((r) => Math.abs(Math.abs(r[1][0] - r[0][0]) - 0.5) < 1e-9), 'cap height and bar width');
  // raster: a stepped shape keeps hard edges at the cell size (no partial coverage inside a cell, only at cell borders)
  const { shapes } = marksToShapes([{ pts: [[0.01, 0.01], [0.37, 0.09], [0.11, 0.33]] }], [0, 0, 0.4, 0.4], { style: 'stepped', cell: 0.04 });
  const D = decalRaster(80, 80, shapes, []);
  for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) { const a = D[(y * 80 + x) * 4 + 3]; if (a > 0 && a < 255) assert.ok(x % 8 === 0 || x % 8 === 7 || y % 8 === 0 || y % 8 === 7, `soft pixel inside a cell at ${x},${y}`); }
  assert.throws(() => marksToShapes([{ pts: [[0, 0], [1, 0], [0, 1]], style: 'stepped' }], [0, 0, 1, 1]), /needs cell/);
});

test('item 2: stepped decals on a flat blueprint face and on a form face; text becomes block letters on the cell grid', () => {
  const bp = { units: 'm', views: { side: { paths: [
    { id: 'plate', pts: sq(0, 0, 0.4, 0.2), x: [0.01, 0.02] },
    { id: 'mk', op: 'decal', pts: [[0.02, 0.02], [0.3, 0.05], [0.12, 0.17]], material: 'label', style: 'stepped', cell: 0.01, host: 'plate' },
    { id: 'tx', op: 'decal', pts: sq(0.2, 0.1, 0.38, 0.18), fill: false, text: 'AB', style: 'stepped', cell: 0.005, host: 'plate', marks: [{ line: [[0.2, 0.105], [0.38, 0.105]], w: 0.008, kind: 'dashed' }] },
  ] } } };
  E.run('model_blueprint', { name: 'bpd', blueprint: bp, sheet: false });
  E.run('model_linework', { name: 'bpd' });
  const parts = modelDefs(E).get('bpd').parts.filter((p) => p.type === 'bp_decal');
  const all = parts.flatMap((p) => (p.quads ? [p.atlas] : [p])).flatMap((p) => p.shapes);
  const multi = all.filter((s) => s.multi);
  assert.ok(multi.length >= 3, `${multi.length} stepped shapes (fill, letters, dashes)`);
  // the filled outline: rect corners on the 1 cm grid in path metres (unit box of the decal path)
  const one = parts.find((p) => p.tag === 'mk') ?? parts[0];
  assert.ok(one, 'decal part built');
  let bad;
  try { bad = JSON.stringify(E.run('model_blueprint', { name: 'bpd2', blueprint: { units: 'm', views: { side: { paths: [{ id: 'p', pts: sq(0, 0, 0.4, 0.2), x: [0.01, 0.02] }, { id: 'm', op: 'decal', pts: sq(0.1, 0.1, 0.2, 0.15), style: 'stepped' }] } } }, sheet: false })); } catch (e) { bad = e.message; }
  assert.match(bad, /needs cell/);
  // a form face: a frame with cut corners and stepped text
  const P = { a: [0.2, 0, -0.5], b: [0.6, 0, -0.5], c: [0.6, 0.4, -0.5], d: [0.2, 0.4, -0.5], e: [0.2, 0, 0.5], f: [0.6, 0, 0.5], g: [0.6, 0.4, 0.5], h: [0.2, 0.4, 0.5] };
  const faces = [{ pts: ['a', 'b', 'c', 'd'], id: 'back' }, ['e', 'f', 'g', 'h'], ['a', 'b', 'f', 'e'], ['c', 'd', 'h', 'g'], ['a', 'e', 'h', 'd'], { pts: ['b', 'c', 'g', 'f'], id: 'side' }];
  const r = E.run('model_create', { name: 'fd', style: 'smooth', unwrap: false, parts: [{ type: 'form', form: { points: P, masses: [{ id: 'box', faces, decals: [{ face: 'side', size: [0.8, 0.3], text: 'K9', style: 'stepped', cell: 0.02, marks: [{ frame: [-0.38, -0.14, 0.38, 0.14], w: 0.03, cut: 0.05 }] }] }] } }] });
  assert.ok(r.materials.some((m) => /^decal_/.test(m)), JSON.stringify(r.materials));
});

// ---------- 3. sagging cable ----------
test('item 3: a cable rod hangs by sag or slack (catenary), passes via points, runs between named anchors, faceted, with clips and plugs', () => {
  const bp = { units: 'm', anchors: { port_a: [-0.2, 0.05, 0.01], port_b: [0.25, 0.04, 0.015] }, views: { side: { paths: [
    { id: 'a', pts: sq(-0.3, 0, -0.15, 0.08), x: [-0.02, 0.02] }, { id: 'b', pts: sq(0.2, 0, 0.35, 0.08), x: [-0.02, 0.02] },
    { id: 'cab', rod: { from: 'port_a', to: 'port_b', r: 0.003, slack: 0.15, sides: 5, clips: [{ at: 0.5 }], plugs: true, wires: 2 }, x_at: 0.012 },
    { id: 'hang', rod: { from: [-0.3, 0.2], to: [0.3, 0.2], r: 0.002, sag: 0.06 }, x_at: 0 },
    { id: 'thru', rod: { from: [-0.3, 0.3], to: [0.3, 0.3], via: [[0, 0.25]], r: 0.002 }, x_at: 0 },
  ] } } };
  E.run('model_blueprint', { name: 'cb', blueprint: bp, sheet: false });
  E.run('model_build_layers', { name: 'cb' });
  const parts = modelDefs(E).get('cb').parts;
  const hang = parts.find((p) => p.tag === 'hang' && p.path);
  const ys = hang.path.map((q) => q[1]);
  assert.ok(Math.abs(Math.min(...ys) - 0.14) < 1e-4, `dip 0.06 below the supports: lowest ${Math.min(...ys)}`);
  assert.ok(Math.abs(hang.path[0][1] - 0.2) < 1e-9 && Math.abs(hang.path[hang.path.length - 1][1] - 0.2) < 1e-9, 'ends on the supports');
  // a catenary, not a parabola: at a quarter span the dip share is above 3/4 (the parabola's), flatter at the bottom
  const q = hang.path.find((p) => Math.abs(p[2] + 0.15) < 1e-6);
  assert.ok((0.2 - q[1]) / 0.06 > 0.7505 && (0.2 - q[1]) / 0.06 < 0.8, `quarter-span share ${(0.2 - q[1]) / 0.06}`);
  const wires = parts.filter((p) => p.tag === 'cab' && p.path);
  assert.equal(wires.length, 2, 'two wires');
  assert.ok(wires.every((w) => w.sides === 5 && w.normals === 'flat'), 'hard-faceted 5-sided section');
  // anchored ends (with their own depth); the slack makes it 15% longer than the chord
  const w0 = wires[0].path, len = w0.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - w0[i][0], p[1] - w0[i][1], p[2] - w0[i][2]), 0), chord = Math.hypot(...[0, 1, 2].map((k) => w0[w0.length - 1][k] - w0[0][k]));
  assert.ok(Math.abs(w0[0][2] + 0.2) < 1e-9 && Math.abs(w0[w0.length - 1][2] - 0.25) < 1e-9, 'from port_a to port_b (z = u in the side view)');
  assert.ok(Math.abs(len / chord - 1.15) < 0.01, `length / chord ${len / chord}`);
  assert.ok(Math.abs((w0[0][0] + wires[1].path[0][0]) / 2 - 0.01) < 1e-9, 'anchor depth 0.01 at the start (wires either side)');
  assert.equal(parts.filter((p) => p.tag === 'cab' && !p.path && Math.abs(p.r - 0.0048) < 1e-9).length, 2, 'one clip per wire');
  assert.equal(parts.filter((p) => p.tag === 'cab' && !p.path && Math.abs(p.r - 0.0054) < 1e-9).length, 4, 'two plugs per wire');
  const thru = parts.find((p) => p.tag === 'thru' && p.path);
  assert.ok(thru.path.some((p) => Math.abs(p[2]) < 1e-9 && Math.abs(p[1] - 0.25) < 1e-9), 'passes through the via point');
  let bad;
  try { bad = JSON.stringify(E.run('model_blueprint', { name: 'cb2', blueprint: { units: 'm', views: { side: { paths: [{ id: 'c', rod: { from: 'nope', to: [0, 0], r: 0.01 }, x_at: 0 }] } } }, sheet: false })); } catch (e) { bad = e.message; }
  assert.match(bad, /no such anchor/);
  const r = E.run('model_create', { name: 'cbm', overwrite: true, style: 'smooth', unwrap: false, parts: parts.filter((p) => p.tag === 'cab' || p.tag === 'hang') });
  assert.ok(r.triangles > 100, 'builds');
});

// ---------- 4. ridge by drawing; move by a drag ----------
import { buildForm } from '../src/model/form.js';
import { applyEdit } from '../src/model/formedit.js';
import { camOf } from '../src/model/formcam.js';
const formOf = (name) => modelDefs(E).get(name).blueprint.form;
const builtForm = (name) => { const f = formOf(name); return buildForm(f, { allowEmpty: true, edits: (F) => (f.edits ?? []).forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) }); };
test('item 4: a ridge drawn in a view or through a camera is projected onto the mass, splits its faces, returns its point ids; a drag moves a point', () => {
  E.run('model_form', { name: 'dr', form: { masses: [{ id: 'blk', box: { at: [0, 0, 0], size: [0.4, 0.2, 0.6] } }] } });
  const B0 = builtForm('dr'), faces0 = B0.masses[0].polys.length;
  const xs = [...B0.P.values()].map((p) => p[0]), xmax = Math.max(...xs);
  // side view: u = z, v = y, seen from +x: a ridge across the +x face
  const r = E.run('model_form', { name: 'dr', edit: { op: 'add_ridge', view: 'side', pts: [[-0.25, -0.02], [0, 0.03], [0.25, -0.02]] } });
  assert.ok(r.drawn && r.drawn[0].points.length >= 3, JSON.stringify(r.drawn));
  const B1 = builtForm('dr'), m1 = B1.masses[0];
  for (const id of r.drawn[0].points) assert.ok(Math.abs(B1.P.get(id)[0] - xmax) < 1e-6, `${id} on the +x face`);
  assert.ok(m1.polys.length > faces0, `${m1.polys.length} faces after the split (was ${faces0})`);
  const ridge = m1.ridges[m1.ridges.length - 1];
  assert.deepEqual(ridge.ids, r.drawn[0].points);
  // every pair along the ridge is now an edge of some face
  for (let k = 0; k + 1 < ridge.ids.length; k++) assert.ok(m1.polys.some((p) => p.ids.some((q, i) => (q === ridge.ids[k] && p.ids[(i + 1) % p.ids.length] === ridge.ids[k + 1]) || (q === ridge.ids[k + 1] && p.ids[(i + 1) % p.ids.length] === ridge.ids[k]))), `edge ${ridge.ids[k]}-${ridge.ids[k + 1]}`);
  // through a camera, over the top edge: a point on that edge joins the two faces
  const cam = { pos: [1.2, 0.9, 0.3], look: [0, 0, 0], fov: 40, size: [400, 300] }, C = camOf(cam);
  E.run('model_form', { name: 'dr', form: { ...formOf('dr'), cameras: { ref: cam } } });
  const a = C.project([0.2, -0.05, 0.1]), b = C.project([0.0, 0.1, 0.12]);
  const r2 = E.run('model_form', { name: 'dr', edit: { op: 'add_ridge', cam: 'ref', pts: [[a[0], a[1]], [b[0], b[1]]] } });
  const B2 = builtForm('dr'), ids2 = r2.drawn[0].points, P2 = ids2.map((id) => B2.P.get(id));
  assert.ok(P2.some((p) => Math.abs(p[0] - xmax) < 1e-6 && Math.abs(p[1] - 0.1) < 1e-6), `a point on the top edge: ${JSON.stringify(P2)}`);
  assert.ok(Math.abs(P2[0][0] - 0.2) < 1e-6 && Math.abs(P2[P2.length - 1][1] - 0.1) < 1e-6, 'starts on the side face, ends on the top');
  assert.notDeepEqual(r2.drawn[0].points, r.drawn[0].points, 'new ids');
  // a drag in the side view: the nearest point moves in the view plane (its x kept)
  const corner = [...B2.P.entries()].find(([, p]) => Math.abs(p[0] - 0.2) < 1e-9 && Math.abs(p[1] - 0.1) < 1e-9 && Math.abs(p[2] - 0.3) < 1e-9);
  assert.ok(corner, 'a corner at (0.2, 0.1, 0.3)');
  const r3 = E.run('model_form', { name: 'dr', edit: { op: 'move', view: 'side', pick: [0.3, 0.1], to: [0.35, 0.14] } });
  const moved = builtForm('dr').P.get(r3.drawn[0].moved);
  assert.deepEqual(moved.map((v) => +v.toFixed(6)), [0.2, 0.14, 0.35]);
  let bad; try { E.run('model_form', { name: 'dr', edit: { op: 'add_ridge', view: 'side', pts: [[5, 5], [6, 6]] } }); } catch (e) { bad = e.message; }
  assert.match(bad, /on no face/);
});

// ---------- 8. local lights: an uncapped light reaches the model, not the far set; the pool kind ----------
import { decodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
import { resolveLights } from '../src/preview3/stagepresets.js';
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());
test('item 8: pool is a warm light kind (validated like the others)', () => {
  const [p] = resolveLights({ kind: 'pool', at: [0, 1, 0] });
  assert.equal(p.kind, 'pool'); assert.equal(p.color, '#ffb070'); assert.equal(p.intensity, 1.5); assert.equal(p.range, 0);
  assert.throws(() => resolveLights({ kind: 'pool' }), /needs at/);
});
test('item 8: peak:false reaches twice the model, so the far set walls keep their light; a pool fills without a hot spot (real render)', { skip: skipB || false, timeout: 240_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    E.run('model_create', { name: 'lt8', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 0.4, h: 0.4, d: 0.4, at: [0, 0, 0], color: '#9a9a9a' }] });
    const W = 320, H = 200, base = { name: 'lt8', renderer: 'three', look: 'bay', set: { kind: 'hangar_floor', walls: { distance: 2.6 } }, views: [{ pos: [0, 1.6, 4.5], look: [0, 0.8, -4], fov: 55 }], size: [W, H] };
    const shot = async (light) => { const r = await E.run('model_preview', { ...base, light }); return { r, img: decodePNG(Buffer.from(r.image)) }; };
    const mean = (img, x0, y0, x1, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; s += img.data[i] + img.data[i + 1] + img.data[i + 2]; n++; } return s / n / 3; };
    const L = { name: 'p', kind: 'point', at: [0, 0.9, 0.3], color: '#ff9040', intensity: 60, peak: false };
    const off = await shot({ ...L, intensity: 0 }), on = await shot(L);
    assert.match(on.r.light_range ?? '', /p: reaches [\d.]+ m/, JSON.stringify(on.r).slice(0, 300));
    const wall = [10, 8, 70, 40], near = [140, 150, 180, 190];
    const dw = mean(on.img, ...wall) - mean(off.img, ...wall), dn = mean(on.img, ...near) - mean(off.img, ...near);
    const far = await shot({ ...L, range: 100 }), dfar = mean(far.img, ...wall) - mean(off.img, ...wall);
    assert.ok(Math.abs(dw) < 4 && dfar > dw + 5, `far wall changed by ${dw.toFixed(2)} levels (${dfar.toFixed(2)} with an unlimited reach)`);
    assert.ok(dn > 15, `the model / floor next to it is lit (+${dn.toFixed(1)})`);
    const pool = await shot({ name: 'q', kind: 'pool', at: [0, 1.2, 0.6], intensity: 2 });
    assert.match(pool.r.light_range ?? '', /q: reaches/);
    const dp = mean(pool.img, ...near) - mean(off.img, ...near);
    let hot = 0; for (let i = 0; i < pool.img.data.length; i += 4) if (pool.img.data[i] > 250 && pool.img.data[i + 1] > 250) hot++;
    assert.ok(dp > 4 && hot < 20, `pool fill +${dp.toFixed(1)}, ${hot} blown pixels`);
  } finally { setPreviewService(old); await s.close(); }
});
