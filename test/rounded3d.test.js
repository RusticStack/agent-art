// P1.3: rounded / curved 2D input in shape, loft, revolve and tube / sweep profiles: watertight,
// smooth normals across arcs and flat at sharp corners, UVs along the true arc length, bounded
// triangle counts, and plain-point definitions that export byte-identical to the base commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { helpText } from '../src/docs.js';
import { expandPath2D, MAX_SEGMENTS } from '../src/path2d.js';
import { PLAIN_DEFS, PLAIN_DIGESTS } from './fixtures/rounded-plain.js';
import { digests } from './fixtures/rounded-digest.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-r3d-')) });
const built = (parts) => buildModel({ name: 't', parts }, { tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const build = (parts) => built(parts).mesh;
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (Math.hypot(...a) * Math.hypot(...b)))));
const watertight = (mesh, what) => {
  const s = manifoldStats(mesh);
  assert.deepEqual([s.open, s.nonManifold, s.flipped], [0, 0, 0], `${what}: closed, manifold, consistent winding (${JSON.stringify(s)})`);
};
/** Triangles whose vertex normals disagree with the winding (outward normals): must be 0. */
function inwardNormals(mesh) {
  let bad = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const v = g.idx[i + k]; return [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]]; });
    const u = p[1].map((x, c) => x - p[0][c]), w = p[2].map((x, c) => x - p[0][c]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (let k = 0; k < 3; k++) { const v = g.idx[i + k]; if (dot([g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]], n) <= 0) { bad++; break; } }
  }
  return bad;
}
/** Faces of a mesh (all groups) as {f, g, v:[{p, n, uv}]}. */
function faces(mesh, pred = () => true) {
  const out = [];
  for (const g of mesh.groups.values()) for (const f of g.faces || []) {
    if (!pred(f)) continue;
    const v = [];
    for (let k = 0; k < f.vc; k++) { const i = f.v + k; v.push({ p: [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]], n: [g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], uv: [g.uv[i * 2], g.uv[i * 2 + 1]] }); }
    out.push({ f, g, v });
  }
  return out;
}
const key = (p) => p.map((x) => Math.round(x * 1e4)).join(',');

// A 24 x 12 plate, corner 1 (24,0) rounded r=4: the other three corners stay sharp.
const PLATE = [[0, 0], [24, 0, 4], [24, 12], [0, 12]];
const CENTRE = [20, 4], RAD = 4;
const onArc = (p) => p[0] >= CENTRE[0] - 1e-6 && p[1] <= CENTRE[1] + 1e-6 && near(Math.hypot(p[0] - CENTRE[0], p[1] - CENTRE[1]), RAD, 1e-6);

test('shape: smooth normals across the arc (radial), flat at the sharp corners, caps flat, watertight', () => {
  const mesh = build([{ type: 'shape', points: PLATE, d: 6 }]);
  watertight(mesh, 'rounded plate');
  assert.equal(inwardNormals(mesh), 0);
  const walls = faces(mesh, (f) => Math.abs(f.n[2]) < 1e-6), caps = faces(mesh, (f) => Math.abs(f.n[2]) > 0.9);
  assert.equal(caps.length, 2);
  for (const c of caps) for (const v of c.v) assert.ok(near(Math.abs(v.n[2]), 1) && near(v.n[0], 0) && near(v.n[1], 0), 'cap normals are flat');
  // vertices on the arc (including its tangent ends) carry the radial normal, whatever face they belong to
  let arcVerts = 0;
  const byPos = new Map();
  for (const w of walls) for (const v of w.v) {
    if (onArc(v.p)) {
      arcVerts++;
      const want = [(v.p[0] - CENTRE[0]) / RAD, (v.p[1] - CENTRE[1]) / RAD, 0];
      assert.ok(angle(v.n, want) < 1e-5, `arc vertex ${v.p} normal ${v.n} is radial`);
    }
    const k = key(v.p);
    (byPos.get(k) || byPos.set(k, []).get(k)).push(v.n);
  }
  assert.ok(arcVerts >= 12, `arc has ${arcVerts} wall vertices`);
  // shared positions: identical normals inside the arc, flat (= the face normal) at the sharp corners
  for (const [k, ns] of byPos) {
    const p = k.split(',').map((x) => Number(x) / 1e4);
    if (onArc(p)) for (const n of ns) assert.ok(angle(n, ns[0]) < 1e-6, `smooth at ${k}`);
  }
  for (const corner of [[0, 0], [24, 12], [0, 12]]) {
    const fs_ = walls.filter((w) => w.v.some((v) => near(v.p[0], corner[0]) && near(v.p[1], corner[1])));
    assert.equal(fs_.length, 2, `two faces meet at ${corner}`);
    for (const w of fs_) for (const v of w.v) assert.ok(angle(v.n, w.f.n) < 1e-6, 'flat normals on the sharp corner faces');
    assert.ok(Math.abs(dot(fs_[0].f.n, fs_[1].f.n)) < 1e-6, 'the two faces meet at 90 deg');
  }
  // adjacent arc faces differ by less than the segment angle
  const arcFaces = walls.filter((w) => w.v.every((v) => onArc(v.p) || onArc([v.p[0], v.p[1]])) && w.f.n[0] * w.f.n[1] < -1e-9);
  const n = arcFaces.length;
  assert.ok(n >= 3 && n <= MAX_SEGMENTS);
  for (const a of arcFaces) for (const b of arcFaces) if (a !== b && a.v.some((x) => b.v.some((y) => key(x.p) === key(y.p)))) assert.ok(angle(a.f.n, b.f.n) <= Math.PI / 2 / n + 1e-6, 'adjacent arc faces turn by one segment angle');
});

test('shape: u follows the true arc length (within 2 %), v the depth', () => {
  const mesh = build([{ type: 'shape', points: PLATE, d: 6 }]);
  const ex = expandPath2D(PLATE, {});
  const walls = faces(mesh, (f) => Math.abs(f.n[2]) < 1e-6).sort((a, b) => a.v[0].uv[0] - b.v[0].uv[0]);
  assert.equal(walls.length, ex.pts.length);
  const W = [...mesh.groups.values()][0].tex.width;
  let acc = 0;
  for (const w of walls) {
    const du = (w.v[1].uv[0] - w.v[0].uv[0]) * W; // top edge A1 -> B1
    const chord = Math.hypot(w.v[1].p[0] - w.v[0].p[0], w.v[1].p[1] - w.v[0].p[1]);
    assert.ok(Math.abs(du - chord) <= 0.02 * chord, `u step ${du} vs edge length ${chord}`);
    assert.ok(near(w.v[0].uv[0], w.v[3].uv[0]) && near(w.v[1].uv[0], w.v[2].uv[0]), 'u constant down the depth');
    acc += du;
  }
  assert.ok(Math.abs(acc - ex.total) <= 0.02 * ex.total, `u adds up to the perimeter (${acc} vs ${ex.total})`);
  const dv = (walls[0].v[0].uv[1] - walls[0].v[3].uv[1]) * [...mesh.groups.values()][0].tex.height;
  assert.ok(near(Math.abs(dv), 6, 1e-4), 'v spans the depth');
});

test('shape on every plane keeps its box; xz / zy / clockwise outlines are watertight and outward', () => {
  const rr = [[0, 0], [24, 0], [24, 12], [0, 12]];
  for (const plane of ['xy', 'xz', 'zy']) {
    for (const pts of [rr, rr.slice().reverse()]) {
      const plain = build([{ type: 'shape', plane, points: pts, d: 6 }]).bounds();
      const mesh = build([{ type: 'shape', plane, points: pts, d: 6, corner_radius: 3 }]);
      watertight(mesh, `${plane} rounded`);
      assert.equal(inwardNormals(mesh), 0, `${plane}: normals outward`);
      const b = mesh.bounds();
      for (let k = 0; k < 3; k++) assert.ok(near(b.min[k], plain.min[k], 1e-5) && near(b.max[k], plain.max[k], 1e-5), `${plane}: same bounding box as the sharp outline`);
    }
  }
  // the outline survives the zy mirror: a corner radius keeps its arc
  const zy = build([{ type: 'shape', plane: 'zy', points: [[0, 0], [24, 0], [24, 12], [0, 12]], corner_radius: 5, d: 4 }]);
  assert.ok(zy.triangles > 12 * 4);
});

test('loft / scale_end with rounded corners: watertight, smooth normals continue through the taper', () => {
  const mesh = build([{ type: 'loft', points: [[-12, -6], [12, -6], [12, 6], [-12, 6]], corner_radius: 3, d: 30, scale_end: [0.4, 0.5], shift_end: [1, 2] }]);
  watertight(mesh, 'rounded loft');
  assert.equal(inwardNormals(mesh), 0);
  const walls = faces(mesh, (f) => Math.abs(f.n[2]) < 0.99);
  // equal positions (shared between neighbouring side faces) get equal normals when the vertex is smooth: every ring vertex of a fully rounded outline
  const byPos = new Map();
  for (const w of walls) for (const v of w.v) { const k = key(v.p); (byPos.get(k) || byPos.set(k, []).get(k)).push(v.n); }
  for (const [k, ns] of byPos) for (const n of ns) assert.ok(angle(n, ns[0]) < 1e-5, `normal continuity at ${k}`);
  // a rounded loft that narrows to a point stays closed
  watertight(build([{ type: 'shape', points: [[0, 0], [10, 0, 2], [10, 10], [0, 10]], d: 8, scale_end: 0 }]), 'loft to a point');
});

test('revolve: filleted shoulders are smooth along the profile; the sharp shoulder stays hard', () => {
  const profile = [[0, 0], [8, 0], [8, 24, 3], [0, 24]];
  const mesh = build([{ type: 'revolve', profile, segments: 16 }]);
  watertight(mesh, 'filleted revolve');
  assert.equal(inwardNormals(mesh), 0);
  const C = [5, 21];
  let arc = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) {
    const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2], rho = Math.hypot(x, z);
    if (rho >= C[0] - 1e-9 && y >= C[1] - 1e-9 && near(Math.hypot(rho - C[0], y - C[1]), 3, 1e-6) && rho > 1e-9) {
      arc++;
      const nr = (rho - C[0]) / 3, ny = (y - C[1]) / 3;
      const want = [(nr * x) / rho, ny, (nr * z) / rho];
      assert.ok(angle([g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], want) < 1e-5, 'profile normal is radial to the fillet centre');
    }
  }
  assert.ok(arc >= 16 * 3, `fillet ring vertices ${arc}`);
  // bottom shoulder (8,0) is a hard 90 deg corner: two distinct normals at its ring
  const at = new Map();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) {
    if (near(g.pos[i * 3 + 1], 0) && near(Math.hypot(g.pos[i * 3], g.pos[i * 3 + 2]), 8)) { const k = key([g.pos[i * 3], 0, g.pos[i * 3 + 2]]); (at.get(k) || at.set(k, []).get(k)).push([g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]]); }
  }
  assert.ok(at.size >= 16);
  for (const ns of at.values()) assert.ok(ns.some((a) => ns.some((b) => angle(a, b) > 1.3)), 'the unrounded shoulder keeps a hard crease');
  // v follows the arc length of the profile
  const ex = expandPath2D(profile, {}, { closed: false, name: 'profile' });
  const g0 = [...mesh.groups.values()][0], H = g0.tex.height;
  const bands = faces(mesh).filter((_, i) => i % 16 === 0);
  assert.equal(bands.length, ex.pts.length - 1);
  for (const b of bands) {
    const dv = (b.v[3].uv[1] - b.v[0].uv[1]) * H, chord = Math.hypot(b.v[3].p[0] - b.v[0].p[0], b.v[3].p[1] - b.v[0].p[1], b.v[3].p[2] - b.v[0].p[2]);
    assert.ok(Math.abs(dv - chord) <= 0.02 * Math.max(chord, 1e-9), `v step ${dv} vs ${chord}`);
  }
  // curve profiles revolve too (a bowl), and the no-axis case stays valid
  watertight(build([{ type: 'revolve', profile: [[0, 0], [10, 4], [14, 14], [0, 14]], spline: [1, 2], segments: 12 }]), 'spline bowl');
});

test('tube / sweep: rounded section profile is smooth round the corners, UVs follow arc length', () => {
  const hx = 4, hy = 3, r = 1.2;
  const mesh = build([{ type: 'tube', path: [[0, 0, 0], [0, 0, 30]], profile: [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]], corner_radius: r }]);
  watertight(mesh, 'rounded rail');
  assert.equal(inwardNormals(mesh), 0);
  const side = faces(mesh, (f) => Math.abs(f.n[2]) < 0.99);
  assert.ok(side.length > 8 * 2);
  for (const w of side) for (const v of w.v) {
    const sx = -v.p[0], sy = v.p[1]; // section x = -world x on this path
    const qx = Math.max(Math.abs(sx) - (hx - r), 0), qy = Math.max(Math.abs(sy) - (hy - r), 0), l = Math.hypot(qx, qy);
    const want = [-Math.sign(sx) * (qx / l), Math.sign(sy) * (qy / l), 0];
    assert.ok(angle(v.n, want) < 1e-4, `section normal at ${v.p}: ${v.n} vs ${want}`);
  }
  // u steps are proportional to edge length everywhere (flat runs and arcs alike)
  const ratios = side.map((w) => ((w.v[1].uv[0] - w.v[0].uv[0]) / Math.hypot(...w.v[1].p.map((x, c) => x - w.v[0].p[c]))));
  const mean = ratios.reduce((s, x) => s + x, 0) / ratios.length;
  for (const q of ratios) assert.ok(Math.abs(Math.abs(q) - Math.abs(mean)) <= 0.02 * Math.abs(mean), `uv/edge ${q} vs ${mean}`);
  // a bent path with a spline section stays closed
  watertight(build([{ type: 'sweep', path: [[0, 0, 0], [0, 10, 20], [0, 0, 40]], curve: 'catmull', segments: 4, profile: [[-3, 0], [0, 2], [3, 0], [0, -2]], spline: true }]), 'spline section on a bent path');
});

test('triangle counts: bounded by the cap, shrinking with the tolerance, tiny for small radii', () => {
  const tri = (o) => build([{ type: 'shape', points: [[0, 0], [60, 0], [60, 30], [0, 30]], d: 4, ...o }]).triangles;
  const sharp = tri({}), plain = tri({ corner_radius: 0 });
  assert.equal(sharp, plain);
  const worst = tri({ corner_radius: 14, tolerance: 1e-9 });
  const walls = 2 * (4 * (MAX_SEGMENTS + 1)), caps = 2 * (4 * (MAX_SEGMENTS + 1) - 2);
  assert.ok(worst <= walls + caps, `capped: ${worst} <= ${walls + caps}`);
  const coarse = tri({ corner_radius: 14, tolerance: 1 }), fine = tri({ corner_radius: 14, tolerance: 0.01 });
  assert.ok(coarse < fine && fine <= worst, `${coarse} < ${fine} <= ${worst}`);
  assert.ok(tri({ corner_radius: 1 }) <= 2 * (4 * 7) + 2 * (4 * 7 - 2), 'a 1 px radius on a 60 px plate costs 6 segments a corner (15 deg steps)');
  assert.ok(tri({ corner_radius: 1 }) >= 2 * (4 * 7) + 2 * (4 * 7 - 2), 'and never fewer than 6');
  assert.equal(tri({ corner_radius: 14, arc_segments: 4 }), 2 * 4 * 5 + 2 * (4 * 5 - 2), 'arc_segments:4 -> 5 vertices a corner');
});

test('notes and errors reach the agent: clamp note in parts[], crossing outline fails with a fix', () => {
  const r = built([{ type: 'shape', points: [[0, 0], [10, 0], [10, 4], [0, 4]], corner_radius: 50, d: 2 }]);
  assert.ok(r.parts[0].notes && /radius 50 reduced to 2/.test(r.parts[0].notes[0]), JSON.stringify(r.parts));
  assert.equal(built([{ type: 'shape', points: [[0, 0], [10, 0], [10, 4], [0, 4]], d: 2 }]).parts[0].notes, undefined, 'plain parts have no notes');
  assert.throws(() => build([{ type: 'shape', points: [[0, 0], [10, 10], [10, 0], [0, 10]], corner_radius: 1, d: 2 }]), { message: /^part 0 \(shape\): points: .*crosses itself.*Fix: .*\nusage: shape \{points:\[\[x,y,r\?\]/s });
  assert.throws(() => build([{ type: 'revolve', profile: [[0, 0], [8, 0, 2], [8, 8]], corner_radius: 'x' }]), { message: /^part 0 \(revolve\): profile: corner_radius must be a number >= 0.*Fix:/s });
  assert.throws(() => build([{ type: 'tube', path: [[0, 0, 0], [0, 0, 9]], profile: [[0, 0], [4, 0, 1], [8, 0]] }]), { message: /^part 0 \(tube\): profile: .*collinear.*Fix:/s });
});

test('help documents the grammar: rounded-2d section, two examples, usage strings', () => {
  const h = helpText({ topic: '3d', section: 'rounded-2d' });
  for (const w of ['[x,y,r]', 'corner_radius', 'chamfer', 'spline', 'bezier', 'tolerance', 'arc_segments', 'receiver', 'Suppressor', 'revolve']) assert.ok(h.includes(w), `help mentions ${w}`);
  assert.match(helpText({ topic: '3d' }), /^- rounded-2d \(~\d+ tok\)/m);
  // both help examples really build
  watertight(build([{ type: 'tube', path: [[0, 0, 0], [0, 0, 60]], profile: [[-4, -3], [4, -3], [4, 3], [-4, 3]], corner_radius: 1.2, texture: '#4a4f58' }]), 'help receiver');
  watertight(build([{ type: 'revolve', profile: [[0, 0], [2.5, 0], [2.5, 4, 1], [5, 4, 1.2], [5, 30, 1.2], [2.5, 30, 1], [2.5, 35], [0, 35]], segments: 20, texture: '#2c2f35' }]), 'help suppressor');
});

test('plain [x,y] definitions export byte-identical glbs to the base commit (next/3d before P1.3)', async () => {
  assert.deepEqual(Object.keys(PLAIN_DEFS), Object.keys(PLAIN_DIGESTS));
  const got = await digests(ROOT);
  for (const name of Object.keys(PLAIN_DIGESTS)) assert.equal(got[name], PLAIN_DIGESTS[name], `${name}: glb bytes unchanged`);
});

test('P1.3 review: concave rounded tube / sweep profiles wind outward (watertight, zero flipped, normals agree)', () => {
  const L = [[-3, -3, 1], [3, -3, 1], [3, -1, 1], [-1, -1, 1], [-1, 3, 1], [-3, 3, 1]];
  for (const [what, parts] of [
    ['straight L', [{ type: 'tube', path: [[0, 0, 0], [0, 0, 30]], profile: L }]],
    ['L on a bent catmull path', [{ type: 'sweep', path: [[0, 0, 0], [0, 10, 20], [0, 0, 40]], curve: 'catmull', segments: 4, profile: L }]],
    ['L with twist, clockwise input', [{ type: 'tube', path: [[0, 0, 0], [0, 0, 30]], twist: 40, profile: L.slice().reverse() }]],
    ['C channel via corner_radius', [{ type: 'tube', path: [[0, 0, 0], [0, 0, 30]], corner_radius: 0.6, profile: [[-4, -4], [4, -4], [4, -3], [-3, -3], [-3, 3], [4, 3], [4, 4], [-4, 4]] }]],
    ['spline lobes (reflex curve)', [{ type: 'tube', path: [[0, 0, 0], [0, 0, 20]], spline: true, profile: [[4, 0], [1, 1], [0, 4], [-1, 1], [-4, 0], [-1, -1], [0, -4], [1, -1]] }]],
  ]) {
    const mesh = build(parts);
    watertight(mesh, what);
    assert.equal(inwardNormals(mesh), 0, `${what}: vertex normals agree with the winding`);
    // signed volume is positive: every wall faces out of the solid
    let vol = 0;
    for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
      const p = [0, 1, 2].map((k) => { const v = g.idx[i + k]; return [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]]; });
      vol += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
    }
    assert.ok(vol > 0, `${what}: positive volume (${vol})`);
  }
});

test('P1.3 review: a collapsing rounded loft takes the face normal at the collapsed end', () => {
  const mesh = build([{ type: 'shape', points: [[-10, -5], [10, -5, 2], [10, 5, 2], [-10, 5]], d: 12, scale_end: [0.5, 0] }]);
  assert.equal(inwardNormals(mesh), 0, 'every vertex normal agrees with its triangle');
  for (const w of faces(mesh, (f) => Math.abs(f.n[2]) < 0.99)) for (const v of w.v) {
    if (Math.abs(v.p[2] - 6) < 1e-9) assert.ok(angle(v.n, w.f.n) < 1e-6 || Math.abs(v.n[2]) < 0.99, 'collapsed end: the face normal');
  }
});

test('P1.3 review: point lists that cannot round fail instead of ignoring a radius', () => {
  const hull = (section) => build([{ type: 'hull', section }]);
  // P1.4 wired rounded hull sections: a radius now rounds the corner (and cannot be mixed with chamfer)
  assert.doesNotThrow(() => hull({ points: [[0, 1], [1, 1, 0.3], [1, -1], [-1, -1], [-1, 1]] }));
  assert.throws(() => hull({ points: [[0, 1], [1, 1, 0.3], [1, -1], [-1, -1], [-1, 1]], chamfer: 0.2 }), { message: /either chamfer or rounded points/ });
  assert.doesNotThrow(() => hull({ points: [[0, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]], chamfer: 0.2 }));
  for (const o of [{ corner_radius: 1 }, { spline: true }, { tolerance: 0.1 }, { arc_segments: 4 }]) {
    for (const type of ['tube', 'sweep']) assert.throws(() => build([{ type, path: [[0, 0, 0], [0, 0, 20]], r: 2, ...o }]), { message: new RegExp(`part 0 \\(${type}\\): ${Object.keys(o)[0]} rounds the custom section "profile".*add profile.*curve:"catmull"`, 's') });
  }
  assert.doesNotThrow(() => build([{ type: 'tube', path: [[0, 0, 0], [0, 0, 20]], r: 2, corner_radius: 0 }]));
  assert.throws(() => build([{ type: 'neon', strokes: [[[0, 0], [4, 0, 1], [4, 4]]], px: 1 }]), { message: /neon strokes are plain \[x,y\]/ });
});

test('P1.3 review: closing-point radius, pasted-3D note and spline-junction note reach parts[].notes', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const closing = build([{ type: 'shape', points: [...sq, [0, 0, 3]], d: 2 }]);
  assert.ok(closing.triangles > 12, 'the repeated closing point rounds the corner');
  assert.ok(built([{ type: 'shape', points: [[0, 0, 5], [10, 0, 5], [10, 10, 5], [0, 10, 5]], d: 2 }]).parts[0].notes.some((n) => /third value 5.*corner radius/.test(n)));
  assert.ok(built([{ type: 'shape', points: [[0, 0], [10, 0], [14, 6, { spline: true }], [10, 12], [0, 12]], corner_radius: 1, d: 2 }]).parts[0].notes.some((n) => /corner_radius was not applied/.test(n)));
  assert.ok(built([{ type: 'shape', points: [[0, 0, { r: 2, n: 3 }], [10, 0], [10, 10], [0, 10]], d: 2 }]).mesh.triangles > 12);
});

test('path2d has no imports: it loads first on its own (pre-existing model3d import cycle untouched)', () => {
  const url = pathToFileURL(path.join(ROOT, 'src', 'path2d.js')).href;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); const o = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'model', 'outline.js')).href)}); console.log(typeof m.expandPath2D, typeof o.shape);`], { encoding: 'utf8' });
  assert.equal(out.trim(), 'function function');
  assert.ok(!/^import /m.test(fs.readFileSync(path.join(ROOT, 'src', 'path2d.js'), 'utf8')));
});
