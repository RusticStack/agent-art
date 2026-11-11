// P1.2: bevel:{width, segments} | "auto" on box (plain, tapered, with insets), cylinder / cone rims,
// shape / loft outlines (plain and rounded), sweep / tube ends and wing panels; extrude and hull fall
// back to a shading-only soft edge. Every bevel stays closed, clamps on thin parts with a note, and the
// reply reports the width, segments and triangles added. The number-only box chamfer is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { helpText } from '../src/docs.js';
import { bevelSpec, fitBevel, filletPolygon, maxOffset, offsetPoly } from '../src/model/bevel.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-bevel-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
/** Build parts in pixel units (px), or in smooth when st is set (metres -> the def is expanded by buildModel). */
const built = (parts, st = {}) => buildModel({ name: 't', ...st, parts }, ctx());
const SM = { style: 'smooth', class: 'prop' };
const watertight = (mesh, what) => {
  const s = manifoldStats(mesh);
  assert.deepEqual([s.open, s.nonManifold, s.flipped], [0, 0, 0], `${what}: closed, manifold, consistent winding (${JSON.stringify(s)})`);
};
const softTris = (mesh) => { let n = 0; for (const g of mesh.groups.values()) for (const f of g.faces || []) if (f.soft) n += f.ic / 3; return n; };
/** Signed volume (px^3). */
function volume(mesh) {
  let v = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
    v += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
  }
  return v;
}

test('box bevel {width, segments}: rounded edges and corners, closed, exact triangle count, flat faces keep their size', () => {
  for (const seg of [1, 2, 3, 5]) {
    const b = built([{ type: 'box', w: 16, h: 12, d: 10, bevel: { width: 2, segments: seg }, color: '#888888' }]);
    watertight(b.mesh, `box seg ${seg}`);
    // 6 faces (2 tris) + 12 edges x seg strips (2 tris) + 8 corners x seg^2 triangles
    assert.equal(b.mesh.triangles, 12 + 24 * seg + 8 * seg * seg, `seg ${seg}`);
    assert.deepEqual(b.mesh.bounds(), { min: [-8, 0, -5], max: [8, 12, 5] });
    assert.equal(b.parts[0].bevel.segments, seg);
    assert.equal(b.parts[0].bevel.triangles_added, 24 * seg + 8 * seg * seg, 'reply: triangles the bevel added');
    assert.equal(softTris(b.mesh), 24 * seg + 8 * seg * seg, 'every bevel triangle is tagged soft');
  }
  // more segments approach the rounded box volume: box - edge (4 - pi) r^2 L - corner (8 - 4/3 pi) r^3
  const r = 2, round = 16 * 12 * 10 - (4 - Math.PI) * r * r * ((16 - 4) + (12 - 4) + (10 - 4)) - (8 - (4 / 3) * Math.PI) * r ** 3;
  const v8 = volume(built([{ type: 'box', w: 16, h: 12, d: 10, bevel: { width: 2, segments: 8 } }]).mesh);
  assert.ok(Math.abs(v8 - round) / round < 0.002, `8 segments within 0.2 % of the rounded box (${v8} vs ${round})`);
  // segments 1 = the old number chamfer, exactly
  const a = built([{ type: 'box', w: 16, h: 12, d: 10, bevel: { width: 2, segments: 1 } }]).mesh, n = built([{ type: 'box', w: 16, h: 12, d: 10, bevel: 2 }]).mesh;
  assert.ok(Math.abs(volume(a) - volume(n)) < 1e-6, 'one segment = the number chamfer volume');
});

test('box bevel on a taper and with inset panels (both were refused before)', () => {
  const t = built([{ type: 'box', w: 16, h: 16, d: 32, taper: [0.5, 0.75], bevel: { width: 1.5, segments: 2 } }]);
  watertight(t.mesh, 'tapered');
  assert.equal(t.mesh.triangles, 12 + 24 * 2 + 8 * 4);
  const plain = volume(built([{ type: 'box', w: 16, h: 16, d: 32, taper: [0.5, 0.75] }]).mesh);
  assert.ok(volume(t.mesh) < plain && volume(t.mesh) > plain * 0.9, 'a bevel removes a little volume');
  // insets: panels on the flat part of their face, the outer edges bevelled
  const ins = built([{ type: 'box', w: 32, h: 16, d: 20, insets: [{ face: 'front', rect: [4, 4, 24, 8], depth: 2 }, { face: 'top', rect: [6, 4, 20, 12], depth: -1 }], bevel: { width: 1, segments: 2 } }]);
  // recessed panels leave the same T-junction edges with or without the bevel (the bevel adds none)
  const open = (m) => manifoldStats(m).open;
  assert.equal(open(ins.mesh), open(built([{ type: 'box', w: 32, h: 16, d: 20, insets: [{ face: 'front', rect: [4, 4, 24, 8], depth: 2 }, { face: 'top', rect: [6, 4, 20, 12], depth: -1 }] }]).mesh));
  const s = manifoldStats(ins.mesh);
  assert.deepEqual([s.nonManifold, s.flipped], [0, 0]);
  assert.ok(ins.parts[0].bevel.triangles_added > 0);
  // a panel touching the edge leaves no room: sharp edges and a note that says how to fix it
  const edge = built([{ type: 'box', w: 32, h: 16, d: 20, insets: [{ face: 'front', rect: [0, 4, 24, 8], depth: 2 }], bevel: { width: 1, segments: 2 } }]);
  assert.match(edge.parts[0].bevel.notes.join(' '), /panel touches the box edge.*move the panel in/);
  // a taper to a point cannot take a geometric bevel: built as before, said so
  const pt = built([{ type: 'box', w: 16, h: 16, d: 32, taper: 0, bevel: { width: 1, segments: 2 } }]);
  assert.match(pt.parts[0].bevel.notes.join(' '), /no geometric bevel on this taper/);
  assert.throws(() => built([{ type: 'box', taper: 0.5, insets: [{ face: 'top', rect: [2, 2, 4, 4], depth: 1 }] }]), /taper and insets cannot be combined/);
});

test('thin parts: an explicit width is clamped with a note; the mesh never overlaps itself', () => {
  const b = built([{ type: 'box', w: 40, h: 2, d: 20, bevel: { width: 3, segments: 3 } }]);
  watertight(b.mesh, 'thin plate');
  assert.match(b.parts[0].bevel.notes[0], /clamped to .* too thin/);
  assert.ok(b.mesh.bounds().max[1] === 2 && volume(b.mesh) > 0);
  const c = built([{ type: 'cylinder', r: 1, h: 30, bevel: { width: 4, segments: 2 } }]);
  watertight(c.mesh, 'thin rod');
  assert.match(c.parts[0].bevel.notes[0], /clamped/);
});

test('cylinder and cone rims: closed, soft bands, caps shrink by the bevel, a cone point has no rim', () => {
  for (const seg of [1, 3]) {
    const c = built([{ type: 'cylinder', r: 8, h: 20, segments: 16, bevel: { width: 2, segments: seg } }]);
    watertight(c.mesh, `cylinder seg ${seg}`);
    // side (16 quads) + 2 rims x seg bands x 16 quads + 2 caps (14 tris each)
    assert.equal(c.mesh.triangles, 32 + 2 * seg * 32 + 28);
    assert.equal(c.parts[0].bevel.triangles_added, 2 * seg * 32);
    assert.deepEqual(c.mesh.bounds().max.map((v) => +v.toFixed(6)), [8, 20, 8]);
  }
  const cone = built([{ type: 'cone', r: 8, h: 20, segments: 16, bevel: { width: 2, segments: 2 } }]);
  watertight(cone.mesh, 'cone');
  assert.equal(cone.parts[0].bevel.triangles_added, 2 * 32, 'only the base rim');
  const fr = built([{ type: 'cylinder', r_bottom: 8, r_top: 4, h: 20, segments: 12, flat: true, bevel: { width: 1, segments: 2 } }]);
  watertight(fr.mesh, 'flat frustum');
});

test('shape / loft outlines: plain, rounded (P1.3) and lofted outlines bevel both rims and stay closed', () => {
  const P = [[0, 0], [30, 0], [30, 10], [15, 20], [0, 10]];
  for (const plane of ['xy', 'xz', 'zy']) {
    const s = built([{ type: 'shape', points: P, d: 8, plane, bevel: { width: 1, segments: 2 } }]);
    watertight(s.mesh, `shape ${plane}`);
    assert.equal(s.parts[0].bevel.triangles_added, 2 * 2 * P.length * 2, `${plane}: 2 rims x 2 bands x 5 edges x 2 tris`);
  }
  const r = built([{ type: 'shape', points: [[0, 0], [30, 0, 6], [30, 10], [15, 20, { r: 3 }], [0, 10]], d: 8, bevel: { width: 1, segments: 2 } }]);
  watertight(r.mesh, 'rounded shape');
  const loft = built([{ type: 'loft', points: [[-10, -6], [10, -6], [10, 6], [-10, 6]], d: 30, scale_end: [0.5, 0.7], bevel: { width: 1, segments: 2 } }]);
  watertight(loft.mesh, 'loft');
  const point = built([{ type: 'loft', points: [[-10, -6], [10, -6], [10, 6], [-10, 6]], d: 30, scale_end: 0, bevel: { width: 1, segments: 2 } }]);
  watertight(point.mesh, 'loft to a point');
  assert.match(point.parts[0].bevel.notes.join(' '), /ends in a line or point/);
});

test('sweep / tube ends: capped ends get a rim bevel, the path length is kept, open ends are untouched', () => {
  const t = built([{ type: 'tube', path: [[0, 0, 0], [0, 20, 0], [10, 30, 0]], r: 3, sides: 12, bevel: { width: 1, segments: 2 } }]);
  watertight(t.mesh, 'tube');
  assert.equal(t.parts[0].bevel.triangles_added, 2 * 2 * 12 * 2);
  const plain = built([{ type: 'tube', path: [[0, 0, 0], [0, 20, 0], [10, 30, 0]], r: 3, sides: 12 }]);
  assert.deepEqual(t.mesh.bounds().min.map((v) => +v.toFixed(5)), plain.mesh.bounds().min.map((v) => +v.toFixed(5)), 'ends stay where the path ends');
  // (a centred profile: an off-axis one has flipped wall faces with or without a bevel, a builder issue before P1.2)
  const sq = built([{ type: 'sweep', path: [[0, 0, 0], [30, 0, 0]], profile: [[-3, -3], [3, -3], [3, 3], [-3, 3]], bevel: { width: 1, segments: 3 } }]);
  watertight(sq.mesh, 'profile sweep');
  const open = built([{ type: 'tube', path: [[0, 0, 0], [0, 20, 0]], r: 3, caps: false, bevel: { width: 1, segments: 2 } }]);
  assert.equal(open.mesh.triangles, built([{ type: 'tube', path: [[0, 0, 0], [0, 20, 0]], r: 3, caps: false }]).mesh.triangles, 'no caps, no rim');
});

test('wing panel edges: section corners filleted along the span (wing assemblies pass bevel through V1)', () => {
  const w = built([{ type: 'wing_panel', span: 48, root: 40, thick: 4, bevel: { width: 0.6, segments: 2 } }]);
  watertight(w.mesh, 'wing');
  assert.ok(w.parts[0].bevel.triangles_added > 0 && softTris(w.mesh) > 0);
});

test('fallbacks: extrude and hull grooves get a shading-only soft edge and say so', () => {
  E.run('create', { name: 'blob', width: 8, height: 8 });
  E.run('draw', { canvas: 'blob', commands: [{ op: 'rect', x: 1, y: 1, w: 6, h: 6, color: '#aa5533' }] });
  const x = built([{ type: 'extrude', canvas: 'blob', depth: 2, bevel: { width: 1, segments: 2 } }]);
  assert.match(x.parts[0].bevel.notes[0], /shading-only soft edge/);
  assert.equal(x.parts[0].bevel.triangles_added, 0);
  const h = built([{ type: 'hull', length: 160, width: 48, height: 32, panel_lines: { every: 24 }, bevel: 'auto' }]);
  assert.match(h.parts[0].bevel.notes[0], /grooves get a shading-only soft edge/);
  assert.ok(softTris(h.mesh) > 0);
});

test('bevel:"auto": width and segments from the class and the part size, in metres in the reply', () => {
  const crate = built([{ type: 'box', w: 0.6, h: 0.4, d: 0.4, bevel: 'auto' }], SM);
  // prop: max(3 mm, 2 % of the thinnest side 0.4 m = 8 mm), at most 12 % -> 8 mm, one segment
  assert.deepEqual(crate.parts[0].bevel, { width_m: 0.008, segments: 1, triangles_added: 32 });
  const gun = built([{ type: 'box', w: 0.03, h: 0.05, d: 0.25, bevel: 'auto' }], { style: 'smooth', class: 'fp_weapon' });
  // fp_weapon: 0.8 mm (> 2 % of 3 cm = 0.6 mm), under 1.5 mm: one segment
  assert.equal(gun.parts[0].bevel.width_m, 0.0008);
  assert.equal(gun.parts[0].bevel.segments, 1);
  const hero = built([{ type: 'box', w: 0.5, h: 0.5, d: 0.5, bevel: 'auto' }], { style: 'smooth', class: 'hero_prop' });
  assert.equal(hero.parts[0].bevel.segments, 2, 'close-up classes get two segments');
  // smooth widths are metres: 0.03 m on a 0.4 m box is 0.96 internal units, reported back as 0.03 m
  const m = built([{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: { width: 0.03, segments: 3 } }], SM);
  assert.equal(m.parts[0].bevel.width_m, 0.03);
  assert.deepEqual(m.mesh.bounds().max.map((v) => +(v / 32).toFixed(6)), [0.2, 0.3, 0.15]);
});

test('pixel: the number chamfer on a box is the old one; a number on other parts stays ignored as before', () => {
  const old = built([{ type: 'box', w: 16, h: 16, d: 16, bevel: 2 }]);
  assert.equal(old.mesh.triangles, 44);
  assert.equal(old.parts[0].bevel, undefined, 'no new reply field on the old path');
  for (const g of old.mesh.groups.values()) for (const f of g.faces) assert.equal(f.soft, undefined, 'pixel faces carry no new tags');
  const cyl = built([{ type: 'cylinder', r: 8, h: 16, bevel: 2 }]), cyl0 = built([{ type: 'cylinder', r: 8, h: 16 }]);
  assert.deepEqual([...cyl.mesh.groups.values()][0].pos, [...cyl0.mesh.groups.values()][0].pos);
  assert.equal(cyl.parts[0].bevel, undefined);
  // in smooth a number is a width (one segment) on every part type
  assert.equal(built([{ type: 'cylinder', r: 0.25, h: 0.5, bevel: 0.02 }], SM).parts[0].bevel.segments, 1);
});

test('bad bevel input: errors say the fix', () => {
  assert.throws(() => built([{ type: 'box', bevel: { width: 2, segments: 40 } }]), /segments must be a whole number 1\.\.12/);
  assert.throws(() => built([{ type: 'cylinder', bevel: { width: -1 } }]), /bevel\.width must be a length >= 0/);
  assert.throws(() => built([{ type: 'box', bevel: 'round' }]), /bevel must be a width .*"auto"/);
  assert.equal(bevelSpec(0), null);
  assert.equal(bevelSpec(false), null);
});

test('2D helpers: offset, room before an edge reverses, fillets', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual(offsetPoly(sq, 1).map((p) => p.map((v) => +v.toFixed(9))), [[1, 1], [9, 1], [9, 9], [1, 9]]);
  assert.ok(Math.abs(maxOffset(sq) - 5) < 1e-9);
  const f = filletPolygon(sq, 2, 4);
  assert.equal(f.pts.length, 4 * 5);
  assert.equal(f.arc.filter(Boolean).length, 16);
  for (const p of f.pts.slice(0, 5)) assert.ok(Math.abs(Math.hypot(p[0] - 2, p[1] - 2) - 2) < 1e-9, 'on the r = 2 arc');
  assert.equal(fitBevel({ width: 5, segments: 2 }, 4, 1.8, []).e, 1.8);
});

test('help: bevel, normals and crease are documented with metres and the fix', () => {
  const h = helpText({ topic: '3d' });
  for (const k of ['bevel', '"auto"', 'segments', 'normals', 'face_weighted', 'crease']) assert.ok(h.includes(k), `art_help 3d mentions ${k}`);
});
