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
  const sq = built([{ type: 'sweep', path: [[0, 0, 0], [30, 0, 0]], profile: [[-3, -3], [3, -3], [3, 3], [-3, 3]], bevel: { width: 1, segments: 3 } }]);
  watertight(sq.mesh, 'profile sweep');
  // an off-axis profile (P1.4 fixed its wall winding): closed, and every stored normal agrees with its triangle's winding
  for (const st of [{}, SM]) {
    const k = st.style ? 1 / 32 : 1;
    const off = built([{ type: 'sweep', path: [[0, 0, 0], [30 * k, 0, 0]], profile: [[2 * k, 2 * k], [8 * k, 2 * k], [8 * k, 6 * k], [2 * k, 6 * k]], bevel: { width: 1 * k, segments: 2 } }], st);
    watertight(off.mesh, 'off-axis profile sweep');
    for (const g of off.mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
      const P = [0, 1, 2].map((q) => [0, 1, 2].map((c) => g.pos[g.idx[i + q] * 3 + c]));
      const e1 = P[1].map((v, j) => v - P[0][j]), e2 = P[2].map((v, j) => v - P[0][j]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const s = [0, 1, 2].reduce((a, q) => a + n[0] * g.nrm[g.idx[i + q] * 3] + n[1] * g.nrm[g.idx[i + q] * 3 + 1] + n[2] * g.nrm[g.idx[i + q] * 3 + 2], 0);
      assert.ok(s > 0, `off-axis sweep ${st.style || 'pixel'}: triangle ${i / 3} normal against its winding`);
    }
  }
  const open = built([{ type: 'tube', path: [[0, 0, 0], [0, 20, 0]], r: 3, caps: false, bevel: { width: 1, segments: 2 } }]);
  assert.equal(open.mesh.triangles, built([{ type: 'tube', path: [[0, 0, 0], [0, 20, 0]], r: 3, caps: false }]).mesh.triangles, 'no caps, no rim');
});

test('wing panel edges: section corners filleted along the span (the wing assembly does not pass bevel yet: a note says so)', () => {
  const w = built([{ type: 'wing_panel', span: 48, root: 40, thick: 4, bevel: { width: 0.6, segments: 2 } }]);
  watertight(w.mesh, 'wing');
  assert.ok(w.parts[0].bevel.triangles_added > 0 && softTris(w.mesh) > 0);
  const asm = built([{ type: 'wing', span: 1.5, root: 1, thick: 0.1, bevel: 'auto' }], SM);
  assert.match(asm.bevels.notes[0], /part 0 \(wing\): bevel is not passed into wing assemblies yet.*wing_panel/);
});

test('fallbacks: extrude keeps hard walls, hull grooves get a shading-only soft edge, unsupported parts say what to use', () => {
  E.run('create', { name: 'blob', width: 8, height: 8 });
  E.run('draw', { canvas: 'blob', commands: [{ op: 'rect', x: 1, y: 1, w: 6, h: 6, color: '#aa5533' }] });
  const x = built([{ type: 'extrude', canvas: 'blob', depth: 2, bevel: { width: 1, segments: 2 } }]);
  assert.match(x.parts[0].bevel.notes[0], /no bevel on a pixel silhouette.*use shape with points and bevel/);
  assert.equal(softTris(x.mesh), 0, 'walls stay hard: no gradient over the whole wall');
  const h = built([{ type: 'hull', length: 160, width: 48, height: 32, panel_lines: { every: 24 }, bevel: 'auto' }]);
  assert.match(h.parts[0].bevel.notes[0], /grooves get a shading-only soft edge/);
  assert.ok(softTris(h.mesh) > 0);
  for (const [type, extra, want] of [['wedge', {}, /box with taper and bevel/], ['dome', { r: 8 }, /corner_radius/], ['rock', {}, /faceted on purpose/], ['revolve', { profile: [[0, 0], [8, 0], [8, 8], [0, 8]] }, /corner_radius/]]) {
    const r = built([{ type, ...extra, bevel: { width: 1, segments: 2 } }]);
    assert.match(r.parts[0].bevel.notes[0], new RegExp(`bevel is not supported on ${type}`), type);
    assert.match(r.parts[0].bevel.notes[0], want, type);
  }
});

test('bevel:"auto": class floors and relative widths, segments, metres in the reply; never over the class budget', () => {
  const crate = built([{ type: 'box', w: 0.6, h: 0.4, d: 0.4, bevel: 'auto' }], SM);
  // prop: max(6 mm floor, 5 % of 0.4 m = 20 mm), at most 12 % -> 20 mm, 2 segments
  assert.deepEqual(crate.parts[0].bevel, { width_m: 0.02, segments: 2, triangles_added: 24 * 2 + 8 * 4, auto: true });
  assert.match(crate.bevels.budget_share, /^\+80 triangles = 1 % of the prop budget \(8000\)$/);
  const gun = built([{ type: 'box', w: 0.03, h: 0.05, d: 0.25, bevel: 'auto' }], { style: 'smooth', class: 'fp_weapon' });
  // fp_weapon: 10 % of 3 cm = 3 mm (> the 1.2 mm floor), 3 segments
  assert.equal(gun.parts[0].bevel.width_m, 0.003);
  assert.equal(gun.parts[0].bevel.segments, 3);
  const hero = built([{ type: 'box', w: 0.5, h: 0.5, d: 0.5, bevel: 'auto' }], { style: 'smooth', class: 'hero_prop' });
  assert.deepEqual([hero.parts[0].bevel.width_m, hero.parts[0].bevel.segments], [0.04, 3]);
  const small = built([{ type: 'box', w: 0.02, h: 0.01, d: 0.02, bevel: 'auto' }], { style: 'smooth', class: 'fp_weapon' });
  assert.deepEqual([small.parts[0].bevel.width_m, small.parts[0].bevel.segments], [0.0012, 1], 'the floor; under 1.5 mm one segment');
  const ship = built([{ type: 'box', w: 4, h: 2, d: 6, bevel: 'auto' }], { style: 'smooth', class: 'vehicle_small' });
  assert.equal(ship.parts[0].bevel.width_m, 0.1, '5 % of 2 m');
  // smooth widths are metres: 0.03 m on a 0.4 m box is 0.96 internal units, reported back as 0.03 m
  const m = built([{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: { width: 0.03, segments: 3 } }], SM);
  assert.equal(m.parts[0].bevel.width_m, 0.03);
  assert.deepEqual(m.mesh.bounds().max.map((v) => +(v / 32).toFixed(6)), [0.2, 0.3, 0.15]);
  // over budget: 140 auto-bevelled boxes at 2 segments (92 triangles each = 12880) exceed prop's 8000;
  // segments drop to 1 (44 each = 6160) and the summary says so
  const many = [...Array(140).keys()].map((i) => ({ type: 'box', w: 0.3, h: 0.3, d: 0.3, at: [(i % 14) * 0.4, 0, Math.floor(i / 14) * 0.4], bevel: 'auto' }));
  const b = built(many, SM);
  assert.equal(b.mesh.triangles, 140 * 44);
  assert.equal(b.parts[0].bevel.segments, 1);
  assert.match(b.bevels.notes.join(' '), /segments capped at 1: 12880 triangles were over the prop budget \(8000\); now 6160/);
});

test('narrow bevels: strips under 0.3 mm are not built (they would collapse in the 0.1 mm weld)', () => {
  const thin = built([{ type: 'box', w: 0.05, h: 0.0006, d: 0.05, bevel: 'auto' }], { style: 'smooth', class: 'fp_weapon' });
  assert.equal(thin.parts[0].bevel.segments, 0);
  assert.match(thin.parts[0].bevel.notes[0], /no auto bevel: at most 0\.00007 m fits this part, under the 0\.0003 m a strip needs/);
  const ex = built([{ type: 'box', w: 0.1, h: 0.1, d: 0.1, bevel: { width: 0.0002, segments: 2 } }], SM);
  assert.equal(ex.mesh.triangles, 12);
  assert.match(ex.parts[0].bevel.notes[0], /bevel width 0\.0002 m is under the 0\.0003 m a strip needs .*not built/);
  const fewer = built([{ type: 'box', w: 0.1, h: 0.1, d: 0.1, bevel: { width: 0.001, segments: 6 } }], SM);
  assert.equal(fewer.parts[0].bevel.segments, 3);
  assert.match(fewer.parts[0].bevel.notes[0], /bevel segments 6 -> 3 \(strips of 0\.00017 m are under the 0\.0003 m minimum\)/);
});

test('notes name the unit: metres in smooth, px in pixel', () => {
  const s = built([{ type: 'box', w: 1.25, h: 0.0625, d: 0.625, bevel: { width: 0.09375, segments: 3 } }], SM);
  assert.match(s.parts[0].bevel.notes[0], /^bevel width 0\.09375 m clamped to 0\.03122 m /);
  const p = built([{ type: 'box', w: 40, h: 2, d: 20, bevel: { width: 3, segments: 3 } }]);
  assert.match(p.parts[0].bevel.notes[0], /^bevel width 3 px clamped to 0\.999 px /);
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
  // the shared unknown-option message (model/options.js), with its "did you mean"
  assert.throws(() => built([{ type: 'box', bevel: { width: 2, segs: 3 } }]), /unknown option "segs" on bevel: the keys are width .* and segments/);
  assert.throws(() => built([{ type: 'box', bevel: { width: 2, segmnets: 3 } }]), /unknown option "segmnets" on bevel \(did you mean "segments"\?\)/);
  assert.throws(() => built([{ type: 'box', bevel: { widht: 2 } }]), /unknown option "widht" on bevel \(did you mean "width"\?\)/);
  assert.equal(bevelSpec(0), null);
  assert.equal(bevelSpec(false), null);
});

test('P1.4 part types: bevel on loft v2 / ribbon says it was not built, hull v2 grooves soften; normals options are no typos', () => {
  const loft2 = { type: 'loft', length: 0.6, shape: 'ellipse', w: 0.2, h: 0.1, scale_along: [1, 0.5] };
  const ribbon = { type: 'ribbon', path: [[0, 0, 0], [0.5, 0.2, 0], [1, 0, 0]], width: 0.3, thickness: 0.03 };
  const hull2 = { type: 'hull', length: 3, width: 0.8, height: 0.6, profile: 'teardrop', panel_lines: { every: 0.5 }, branches: [{ length: 2, width: 0.3, height: 0.3, profile: 'cylinder', at: [0.6, 0.2, -0.2], mirror: 'x' }] };
  for (const [p, re] of [[loft2, /not built on loft v2 .*caps:"round"/], [ribbon, /not supported on ribbon: nothing was bevelled; use corner_radius/]]) {
    for (const bevel of [{ width: 0.01, segments: 2 }, 'auto']) {
      const r = built([{ ...p, bevel }], SM), r0 = built([p], SM);
      assert.match(r.parts[0].bevel.notes.join(' '), re, `${p.type} ${JSON.stringify(bevel)}`);
      assert.equal(r.mesh.triangles, r0.mesh.triangles, `${p.type}: nothing was added`);
    }
  }
  // hull v2: a preset hull softens its grooves; with unioned branches the union drops the groove tags and the note says so
  const h = built([{ ...hull2, branches: undefined, bevel: 'auto' }], SM);
  assert.match(h.parts[0].bevel.notes.join(' '), /grooves get a shading-only soft edge/);
  assert.match(built([{ ...hull2, bevel: 'auto' }], SM).parts[0].bevel.notes.join(' '), /not supported on a hull whose branches are unioned .*join:"none"/);
  const hn = built([{ ...hull2, branches: hull2.branches.map((b) => ({ ...b, join: 'none' })), bevel: 'auto' }], SM);
  assert.match(hn.parts[0].bevel.notes.join(' '), /grooves get a shading-only soft edge/);
  // the new options are known to the shared unknown-option check (no "did you mean" for them) ...
  for (const p of [loft2, ribbon, hull2]) assert.doesNotThrow(() => built([{ ...p, normals: 'face_weighted', crease: 30, hard: false, bevel: 'auto' }], SM), p.type);
  // ... and a misspelt one is still caught on the part types that check
  assert.throws(() => built([{ ...ribbon, bevle: 'auto' }], SM), /unknown option "bevle" on ribbon \(did you mean "bevel"\?\)/);
  // a bad key inside bevel errors on the new types too
  assert.throws(() => built([{ ...loft2, bevel: { width: 0.01, segs: 2 } }], SM), /unknown option "segs" on bevel/);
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
