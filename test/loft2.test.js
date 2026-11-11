// P1.4: loft v2 (N sections along a spine), rotation-minimising frames, ribbons, tube up:"auto".
// Every test here fails on the base commit (loft ignored sections / spine, ribbon did not exist,
// tube rejected up:"auto", there was no frames module).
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
import { spineCurve, rmFrames, maxFrameJump } from '../src/model/frames.js';
import { sectionOutline, resample } from '../src/model/sections.js';
import { LOFT_SEGMENTS } from '../src/model/loft2.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-loft2-')) });
const built = (parts, extra = {}) => buildModel({ name: 't', parts, ...extra }, { tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const build = (parts, extra) => built(parts, extra).mesh;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const watertight = (mesh, what) => { const s = manifoldStats(mesh); assert.deepEqual([s.open, s.nonManifold, s.flipped], [0, 0, 0], `${what}: closed, manifold, consistent winding (${JSON.stringify(s)})`); };
/** Signed volume (positive = outward winding). */
function volume(mesh) {
  let v = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
    v += dot(p[0], [p[1][1] * p[2][2] - p[1][2] * p[2][1], p[1][2] * p[2][0] - p[1][0] * p[2][2], p[1][0] * p[2][1] - p[1][1] * p[2][0]]) / 6;
  }
  return v;
}
/** Triangles whose vertex normals disagree with the winding: must be 0. */
function inward(mesh) {
  let bad = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
    const u = p[1].map((x, c) => x - p[0][c]), w = p[2].map((x, c) => x - p[0][c]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (let k = 0; k < 3; k++) { const j = g.idx[i + k]; if (dot([g.nrm[j * 3], g.nrm[j * 3 + 1], g.nrm[j * 3 + 2]], n) <= 0) { bad++; break; } }
  }
  return bad;
}
const faceList = (mesh) => { const out = []; for (const g of mesh.groups.values()) for (const f of g.faces || []) out.push({ f, g }); return out; };
const vert = (g, i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];

const FUSE = { type: 'loft', spine: [[0, 0, 0], [0, 10, 40], [20, 30, 80]], sections: [{ shape: 'circle', r: 8 }, { at: 0.5, points: [[-6, -4], [6, -4], [6, 4, 2], [-6, 4]] }, { shape: 'rect', w: 10, h: 4, corner_radius: 1 }], caps: { start: 'round', end: 'point' } };

test('loft v2: three sections with different point counts on a curved spine: watertight, outward, tagged, reported', () => {
  const r = built([FUSE]);
  watertight(r.mesh, 'fuselage loft');
  assert.ok(volume(r.mesh) > 0, 'outward winding (positive volume)');
  assert.equal(inward(r.mesh), 0, 'every vertex normal agrees with its triangle');
  const regions = new Set(faceList(r.mesh).map(({ f }) => f.region));
  assert.deepEqual([...regions].sort(), ['cap_end', 'cap_start', 'side']);
  const sections = new Set(faceList(r.mesh).filter(({ f }) => f.region === 'side').map(({ f }) => f.section));
  assert.deepEqual([...sections].sort(), [0, 1], 'side faces carry the section their span starts from (the last section only ends spans)');
  assert.ok(faceList(r.mesh).every(({ f }) => f.region === 'cap_start' || f.region === 'cap_end' || Number.isInteger(f.ring)), 'ring ids on the side');
  const b = r.parts[0].body;
  assert.ok(b && b.watertight === true && b.triangles === r.mesh.triangles && b.length_m > 2.5 && b.length_m < 4, `body stats ${JSON.stringify(b)}`);
  assert.deepEqual(b.max_section_m, [0.5, 0.5], 'the 16 px circle is the max section (0.5 m)');
});

test('loft v2: caps flat, round, point stay closed; open leaves both rims open; round reaches out by cap_length', () => {
  for (const caps of ['flat', 'round', 'point']) watertight(build([{ type: 'loft', length: 40, shape: 'circle', r: 6, caps }]), `caps ${caps}`);
  const open = build([{ type: 'loft', length: 40, shape: 'circle', r: 6, caps: 'open', around: 20 }]);
  assert.equal(manifoldStats(open).open, 40, 'two open rims of 20 edges');
  const round = build([{ type: 'loft', length: 40, shape: 'circle', r: 6, caps: 'round', cap_length: 9 }]).bounds();
  assert.ok(Math.abs(round.max[2] - 29) < 1e-6 && Math.abs(round.min[2] + 29) < 1e-6, `round caps add 9 px each end (${round.min[2]}..${round.max[2]})`);
  const point = build([{ type: 'loft', length: 40, shape: 'circle', r: 6, caps: { start: 'flat', end: 'point' } }]).bounds();
  assert.ok(Math.abs(point.max[2] - 29) < 1e-6 && Math.abs(point.min[2] + 20) < 1e-6, 'point: 1.5 x the mean half size at the end, flat at the start');
});

test('frames: a spine that starts vertical, then levels out: no flip, the section up is world up on the level run', () => {
  const C = spineCurve([[0, 0, 0], [0, 40, 0], [0, 60, 20], [0, 60, 80]]);
  const S = Array.from({ length: 65 }, (_, k) => C.at(k / 64));
  const F = rmFrames(S, { up: 'auto' });
  assert.ok(maxFrameJump(F) < 1, `rotation-minimising (worst ${maxFrameJump(F)} deg)`);
  const last = F[F.length - 1];
  assert.ok(dot(last.N, [0, 1, 0]) > 0.999, `up on the level run = +y (${last.N})`);
  // the old tube frame turned the same profile on its side; Q1 fixed that for a custom profile with no up (the profile takes the
  // direction of the first bend), so the default is level too now; round tubes keep their old frame (test/q1.test.js)
  // up, then level along +x: the profile's width should lie across z
  const flat = (up) => { const m = build([{ type: 'tube', path: [[0, 0, 0], [0, 40, 0], [1, 40, 0], [80, 40, 0]], profile: [[-8, -1], [8, -1], [8, 1], [-8, 1]], ...(up ? { up } : {}) }]); const b = m.bounds(); return b.max[2] - b.min[2]; };
  const w0 = flat(null), w1 = flat('auto'), w2 = flat('world');
  assert.ok(w0 > 15, `default tube (Q1): the 16 px wide profile lies flat once the path levels out (z extent ${w0})`);
  assert.ok(w1 > 15 && w2 > 15, `up:"auto" / "world": the profile lies flat, 16 px across z (${w1}, ${w2})`);
  watertight(build([{ type: 'loft', spine: [[0, 0, 0], [0, 40, 0], [0, 60, 20], [0, 60, 80]], points: [[-8, -2], [8, -2], [8, 2], [-8, 2]] }]), 'vertical-start loft');
});

test('frames: looping spines (a vertical loop, a closed ring, a helix) never flip', () => {
  const loop = spineCurve([[0, 0, 0], [0, 0, 60], [0, 40, 90], [0, 80, 60], [0, 40, 30], [0, 20, 120], [0, 20, 180]]);
  for (const up of ['auto', 'world']) {
    const F = rmFrames(Array.from({ length: 200 }, (_, k) => loop.at(k / 199)), { up });
    assert.ok(maxFrameJump(F) < 12, `vertical loop, up ${up}: worst step ${maxFrameJump(F).toFixed(2)} deg`);
  }
  const ring = spineCurve({ points: [[0, 0, 0], [40, 40, 0], [0, 80, 0], [-40, 40, 0]], closed: true });
  const F = rmFrames(Array.from({ length: 64 }, (_, k) => ring.at(k / 64)), { closed: true });
  assert.ok(maxFrameJump(F) < 8, 'closed ring');
  const m = build([{ type: 'loft', spine: { points: [[0, 0, 0], [40, 40, 0], [0, 80, 0], [-40, 40, 0]], closed: true }, shape: 'ellipse', w: 10, h: 6 }]);
  watertight(m, 'closed ring loft (no caps)');
  assert.ok(volume(m) > 0);
  const helix = spineCurve(Array.from({ length: 13 }, (_, k) => [30 * Math.cos(k), 8 * k, 30 * Math.sin(k)]));
  assert.ok(maxFrameJump(rmFrames(Array.from({ length: 120 }, (_, k) => helix.at(k / 119)))) < 6, 'helix');
  watertight(build([{ type: 'loft', spine: Array.from({ length: 13 }, (_, k) => [30 * Math.cos(k), 8 * k, 30 * Math.sin(k)]), shape: 'rect', w: 8, h: 3 }]), 'helix loft');
});

test('sections: resampled to one count, aligned at the top centre, corners kept', () => {
  const sq = sectionOutline({ points: [[-5, -5], [5, -5], [5, 5], [-5, 5]] });
  assert.deepEqual(sq.pts[0], [0, 5], 'starts at the top centre');
  const r = resample(sq, 16);
  for (const c of [[-5, 5], [-5, -5], [5, -5], [5, 5]]) assert.ok(r.pts.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 1e-9), `corner ${c} kept`);
  const circ = resample(sectionOutline({ shape: 'circle', r: 5 }), 16);
  assert.ok(Math.abs(circ.pts[0][0]) < 1e-9 && circ.pts[0][1] > 4.99, 'circle starts at the top too: no twist between the two');
  // a clockwise outline is made counter-clockwise
  const cw = sectionOutline({ points: [[-5, 5], [5, 5], [5, -5], [-5, -5]] });
  let a = 0; for (let i = 0; i < cw.pts.length; i++) { const p = cw.pts[i], q = cw.pts[(i + 1) % cw.pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  assert.ok(a > 0, 'CCW');
  // straight loft of a square into a circle: column 0 stays at the top of every ring
  const m = build([{ type: 'loft', length: 60, sections: [{ points: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }, { shape: 'circle', r: 6 }], around: 16 }]);
  watertight(m, 'square to circle');
});

test('loft v2: scale_along and twist curves, offsets, UVs along and around, deterministic', () => {
  const m = build([{ type: 'loft', length: 100, shape: 'rect', w: 20, h: 4, scale_along: [[0, 1], [1, 0.5]], twist: 90, caps: 'flat' }]);
  const end = faceList(m).find(({ f }) => f.region === 'cap_end');
  const pts = Array.from({ length: end.f.vc }, (_, k) => vert(end.g, end.f.v + k));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 9.9 && Math.max(...xs) - Math.min(...xs) < 2.1, 'end section: half size, turned 90 deg (10 tall, 2 wide)');
  const off = build([{ type: 'loft', length: 40, sections: [{ shape: 'circle', r: 4 }, { shape: 'circle', r: 4, offset: [0, 10] }] }]).bounds();
  assert.ok(Math.abs(off.max[1] - 14) < 1e-6, 'offset moves the far section up');
  // v grows along the spine, u around
  const side = faceList(m).filter(({ f }) => f.region === 'side');
  for (const { f, g } of side.slice(0, 8)) { const v = [0, 1, 2, 3].map((k) => g.uv[(f.v + k) * 2 + 1]); assert.ok(v[3] > v[0] && v[2] > v[1], 'v along the spine'); }
  const a = build([FUSE]), b = build([FUSE]);
  for (const [k, g] of a.groups) assert.deepEqual(Array.from(b.groups.get(k).pos), Array.from(g.pos), 'same input, same positions');
});

test('loft v2: default counts follow the model class; around / rings override', () => {
  const ring = (cls) => built([{ type: 'loft', length: 40, shape: 'circle', r: 6 }], cls ? { class: cls } : {}).parts[0].body.around;
  assert.equal(ring(null), LOFT_SEGMENTS.prop[0]);
  assert.equal(ring('vehicle_large'), LOFT_SEGMENTS.vehicle_large[0]);
  assert.ok(LOFT_SEGMENTS.vehicle_large[0] > LOFT_SEGMENTS.prop[0]);
  assert.equal(built([{ type: 'loft', length: 40, shape: 'circle', r: 6, around: 9 }]).parts[0].body.around, 9);
});

test('loft v2: errors name the fix; the old two-section loft is unchanged by the dispatch', () => {
  assert.throws(() => build([{ type: 'loft', sections: [{ at: 0.6, shape: 'circle', r: 2 }, { at: 0.2, shape: 'circle', r: 2 }] }]), /sections must be in order of at/);
  assert.throws(() => build([{ type: 'loft', sections: [{ r: 2 }] }]), /needs points.*or shape/);
  assert.throws(() => build([{ type: 'loft', sections: [{ shape: 'blob' }] }]), /shape must be one of circle/);
  assert.throws(() => build([{ type: 'loft', length: 9, shape: 'circle', caps: 'dome' }]), /caps must be flat\|round\|point\|open/);
  assert.throws(() => build([{ type: 'loft', spine: [[0, 0, 0], [0, 0, 0]], shape: 'circle' }]), /the same point/);
  // old loft: no sections / spine -> the shape builder, no body stats
  const old = built([{ type: 'loft', points: [[-12, 0], [12, 0], [10, 10], [-10, 10]], d: 64, scale_end: [0.3, 0.4] }]);
  assert.equal(old.parts[0].body, undefined);
});

test('loft v2: a spine that bends tighter than the section says the surface folds', () => {
  const r = built([{ type: 'loft', spine: { points: [[0, 0, 0], [0, 0, 20], [4, 0, 22], [4, 0, 0]], curve: 'catmull' }, shape: 'circle', r: 10 }]);
  assert.ok((r.parts[0].notes || []).some((n) => /bends tighter.*folds/.test(n)), JSON.stringify(r.parts[0].notes));
});

test('ribbon: varying width and thickness, level by default, closed ends, taper', () => {
  const r = built([{ type: 'ribbon', path: [[-100, 60, 0], [0, 60, 0], [100, 60, 0]], width: [[0, 20], [0.5, 60], [1, 20]], thickness: 4 }]);
  watertight(r.mesh, 'ribbon');
  assert.ok(volume(r.mesh) > 0);
  const b = r.mesh.bounds();
  assert.ok(Math.abs(b.max[2] - b.min[2] - 60) < 0.5 && Math.abs(b.max[1] - b.min[1] - 4) < 1e-6, `60 wide at the middle, 4 thick (${JSON.stringify(b)})`);
  assert.deepEqual(r.parts[0].body.max_section_m, [1.875, 0.125]);
  // level: the top faces of a level path face up
  const top = faceList(r.mesh).filter(({ f }) => f.region === 'side' && f.n[1] > 0.9);
  assert.ok(top.length > 10, 'a flat top surface');
  // a path that starts vertical still lies flat where it levels out (the SE canopy case)
  const v = build([{ type: 'ribbon', path: [[0, 0, 0], [0, 60, 0], [10, 70, 0], [80, 70, 0]], width: 30, thickness: 3 }]);
  watertight(v, 'vertical-start ribbon');
  const lvl = faceList(v).filter(({ f, g }) => f.region === 'side' && vert(g, f.v)[0] > 40);
  assert.ok(lvl.some(({ f }) => f.n[1] > 0.95), 'flat on the level run');
  for (const end of ['taper', 'cut']) watertight(build([{ type: 'ribbon', path: [[0, 0, 0], [50, 10, 30], [100, 0, 0]], width: 30, thickness: 3, end }]), `end ${end}`);
  assert.throws(() => build([{ type: 'ribbon', path: [[0, 0, 0], [10, 0, 0]], width: 0 }]), /width and thickness must be > 0/);
});

test('help: the curved-bodies section has the three worked examples and they build', () => {
  const t = helpText({ topic: '3d', section: 'curved-bodies' });
  for (const s of ['Fuselage with camber and a flat belly', 'Swept canopy roof on two supports', 'Thick swept wing from a hull', 'watertight']) assert.ok(t.includes(s), s);
  const ex = [
    { type: 'hull', id: 'body', length: 288, width: 72, height: 56, profile: 'teardrop', nose: 'round', tail: 'pointed', max_at: 0.6, belly: 0.8, camber: 10, nose_y: -0.3, panel_lines: { rings: [0.4, 0.7] } },
    { type: 'canopy', on_hull: { hull: 'body', t: 0.72, u: 0 } },
    { type: 'ribbon', path: [[-160, 120, 0], [0, 150, -40], [160, 120, 0]], width: [[0, 60], [0.5, 110], [1, 60]], thickness: 6, color: '#eceae4' },
    { type: 'cylinder', r: 5, h: 117, at: [-150, 0, 0] }, { type: 'cylinder', r: 5, h: 117, at: [150, 0, 0] },
    { type: 'hull', length: 140, width: 14, plan: [[0, 7], [1, 3]], profile: [[0, 40, -36], [1, 6, -14]], section: { n: 2, n_bottom: 1.2 }, rotate: [90, 0, 90], at: [90, 30, 0], mirror: 'x' },
  ];
  const r = built(ex);
  const of = (t) => r.parts.filter((p) => p.type === t);
  assert.ok(of('hull')[0].body.watertight && of('ribbon')[0].body.watertight, 'fuselage and roof are closed');
  const wing = of('hull').at(-1); // the canopy assembly brings its own bubble hull
  assert.ok(wing.triangles > 100 && wing.copies === 2, 'wing and its mirror');
});

// ---------- P1.4 review fixes ----------
import { LENGTHS, NOT_LENGTH, partToInternal } from '../src/model/style.js';
import { readFileSync } from 'node:fs';

test('review 1: flat value lists are spread evenly along the spine (width, thickness, twist, scale_along)', () => {
  const wid = (w) => { const m = build([{ type: 'ribbon', path: [[0, 0, 0], [100, 0, 0], [200, 0, 0]], width: w, thickness: 4, end: 'cut' }]); const at = (x) => { let lo = Infinity, hi = -Infinity; for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (Math.abs(g.pos[i] - x) < 1e-6) { lo = Math.min(lo, g.pos[i + 2]); hi = Math.max(hi, g.pos[i + 2]); } return hi - lo; }; return [at(0), at(200)]; };
  const [a0, a1] = wid([40, 90]);
  assert.ok(Math.abs(a0 - 40) < 1e-6 && Math.abs(a1 - 90) < 1e-6, `width [40, 90]: 40 at the start, 90 at the end (${a0}, ${a1})`);
  const end = (part) => { const m = build([{ type: 'loft', length: 100, shape: 'rect', w: 20, h: 4, caps: 'flat', ...part }]); const f = faceList(m).find(({ f }) => f.region === 'cap_end'); const P = Array.from({ length: f.f.vc }, (_, k) => vert(f.g, f.f.v + k)); return [Math.max(...P.map((p) => p[0])) - Math.min(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1])) - Math.min(...P.map((p) => p[1]))]; };
  const [tx, ty] = end({ twist: [0, 90] });
  assert.ok(ty > 19.9 && tx < 4.1, `twist [0, 90]: the end is turned 90 deg (${tx} x ${ty})`);
  const [sx, sy] = end({ scale_along: [1, 0.3] });
  assert.ok(Math.abs(sx - 6) < 1e-6 && Math.abs(sy - 1.2) < 1e-6, `scale_along [1, 0.3]: a taper to 0.3 on both axes (${sx} x ${sy})`);
});

test('review 1: every curve-valued length is converted in all three shapes (number, flat list, rows); builders parse them with the shared rule', () => {
  let n = 0;
  for (const [type, table] of Object.entries(LENGTHS)) for (const [key, kind] of Object.entries(table)) {
    if (kind !== 'ncurve') continue;
    n++;
    const c = (v) => partToInternal({ type, [key]: v }, 32)[key];
    assert.equal(c(1.5), 48, `${type}.${key} number`);
    assert.deepEqual(c([1.5, 3]), [48, 96], `${type}.${key} flat list: every value converted`);
    assert.deepEqual(c([[0, 1.5], [1, 3, 2]]), [[0, 48], [1, 96, 64]], `${type}.${key} rows: t kept, values converted`);
  }
  assert.ok(n >= 2, 'ribbon width / thickness are curve lengths');
  // a curve option parsed in loft2.js is either a curve length (ncurve) or classified as not a length
  const src = readFileSync(new URL('../src/model/loft2.js', import.meta.url), 'utf8');
  const keys = [...new Set([...src.matchAll(/curve[12]\(a\.(\w+)/g)].map((m) => m[1]))];
  assert.ok(keys.length >= 4, keys.join(','));
  for (const k of keys) assert.ok(['loft', 'ribbon'].some((t) => LENGTHS[t]?.[k] === 'ncurve' || (NOT_LENGTH[t] || []).includes(k)), `curve option ${k}: classify it as ncurve (a length) or in NOT_LENGTH`);
  for (const t of ['loft', 'ribbon']) for (const [k, kind] of Object.entries(LENGTHS[t])) if (keys.includes(k)) assert.equal(kind, 'ncurve', `${t}.${k} is parsed as a curve, so its length kind must be ncurve`);
});

test('review 2: a curve in the placement scale is an error naming scale_along; NaN geometry is never reported as built', () => {
  assert.throws(() => build([{ type: 'loft', length: 100, shape: 'circle', r: 10, scale: [[0, 1], [1, 0.3]] }]), /scale is the placement scale.*scale_along/);
  assert.throws(() => build([{ type: 'box', w: 10, h: 10, d: 10, scale: [[1, 2]] }]), /scale is the placement scale/);
  assert.throws(() => build([{ type: 'box', w: 10, h: 10, d: 10, rotate: ['a', 0, 0] }]), /non-finite coordinate/);
});

test('review 5: conflicting options are errors with the fix', () => {
  assert.throws(() => build([{ type: 'loft', length: 500, spine: [[0, 0, 0], [0, 0, 100]], shape: 'circle', r: 10 }]), /either spine .* or length/);
  assert.throws(() => build([{ type: 'loft', length: 100, points: [[-5, -5], [5, -5], [5, 5], [-5, 5]], sections: [{ shape: 'circle', r: 10 }] }]), /points on the part and sections both/);
  assert.throws(() => build([{ type: 'loft', spine: [[0, 0, 0], [0, 0, 100]], points: [[-5, -5], [5, -5], [5, 5], [-5, 5]], scale_end: 0.2 }]), /scale_end belongs to the old two-section loft.*scale_along/);
  assert.throws(() => build([{ type: 'ribbon', path: [[0, 0, 0], [9, 0, 0]], spine: [[0, 0, 0], [9, 0, 0]] }]), /either path or spine/);
});

test('review 6: per-section twist on a straight two-section loft gets rings (no pinch)', () => {
  const vol = (parts) => volume(build(parts));
  const a = vol([{ type: 'loft', spine: [[0, 0, 0], [0, 0, 100]], sections: [{ shape: 'rect', w: 20, h: 6 }, { shape: 'rect', w: 20, h: 6, twist: 90 }] }]);
  const b = vol([{ type: 'loft', spine: [[0, 0, 0], [0, 0, 100]], sections: [{ shape: 'rect', w: 20, h: 6 }], twist: 90 }]);
  assert.ok(Math.abs(a - b) / b < 0.01, `same volume as the part twist (${a} vs ${b})`);
});

test('review 7: a linear spine corner is mitred (no fold); a too-sharp one is named', () => {
  for (const deg of [45, 90, 120]) {
    const r = (deg * Math.PI) / 180;
    const m = built([{ type: 'loft', spine: { points: [[0, 0, 0], [0, 0, 60], [60 * Math.sin(r), 0, 60 + 60 * Math.cos(r)]], curve: 'linear' }, shape: 'circle', r: 6 }]);
    watertight(m.mesh, `${deg} deg corner`);
    assert.equal(inward(m.mesh), 0, `${deg} deg: no folded triangles`);
    assert.equal(m.parts[0].notes, undefined);
  }
  const sharp = built([{ type: 'loft', spine: { points: [[0, 0, 0], [0, 0, 60], [20, 0, 4]], curve: 'linear' }, shape: 'circle', r: 6 }]);
  assert.ok((sharp.parts[0].notes || []).some((n) => /corner 1 turns .* too sharp/.test(n)), JSON.stringify(sharp.parts[0].notes));
});

test('review 8: misspelt options name the nearest valid one (loft v2, old loft, ribbon)', () => {
  assert.throws(() => build([{ type: 'loft', length: 50, shape: 'circle', r: 5, scale_alng: [1, 0.5] }]), /unknown option "scale_alng" on loft \(did you mean "scale_along"\?\)/);
  assert.throws(() => build([{ type: 'loft', length: 50, points: [[-5, -5], [5, -5], [5, 5], [-5, 5]], sectons: [] }]), /unknown option "sectons" on loft \(did you mean "sections"\?\)/);
  assert.throws(() => build([{ type: 'ribbon', path: [[0, 0, 0], [50, 0, 0]], widht: 20 }]), /unknown option "widht" on ribbon \(did you mean "width"\?\)/);
  // the old loft keeps building with its own options
  assert.doesNotThrow(() => build([{ type: 'loft', points: [[-12, 0], [12, 0], [10, 10], [-10, 10]], d: 64, scale_end: [0.3, 0.4], texture: '#888888' }]));
});

test('review 10: tube vertical-start hint, hermite in the curve error, help notes', () => {
  const r = built([{ type: 'tube', path: [[0, 0, 0], [0, 40, 0], [40, 40, 0]], profile: [[-8, -1], [8, -1], [8, 1], [-8, 1]] }]);
  assert.ok((r.parts[0].notes || []).some((n) => /starts \(nearly\) vertical.*up:"auto"/.test(n)));
  assert.equal(built([{ type: 'tube', path: [[0, 0, 0], [0, 40, 0], [40, 40, 0]], profile: [[-8, -1], [8, -1], [8, 1], [-8, 1]], up: 'auto' }]).parts[0].notes, undefined);
  assert.throws(() => spineCurve({ points: [[0, 0, 0], [0, 0, 1]], curve: 'nurbs' }), /catmull, linear, bezier or hermite/);
  const h = helpText({ topic: '3d', section: 'curved-bodies' });
  for (const s of ['bow distance', 'Smooth style (metres', 'Value lists']) assert.ok(h.includes(s), s);
  assert.ok(helpText({ topic: '3d', section: 'parts' }).includes('up?:[x,y,z]|"auto"|"world"'));
});

test('review 12: resample keeps corners that fall between samples; a closed non-planar ring (38 deg of raw frame mismatch) meets itself (seam roll)', () => {
  const o = sectionOutline({ points: [[-7, -3], [7, -3], [7, 3], [-7, 3]] });
  const r = resample(o, 13);
  for (const c of [[-7, 3], [-7, -3], [7, -3], [7, 3]]) assert.ok(r.pts.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 1e-9), `corner ${c} kept with 13 samples`);
  assert.equal(r.sharp.filter(Boolean).length, 4);
  const knot = Array.from({ length: 12 }, (_, k) => { const a = (2 * Math.PI * k) / 12; return [40 * Math.cos(a) + 15 * Math.cos(2 * a), 25 * Math.sin(3 * a), 40 * Math.sin(a) - 15 * Math.sin(2 * a)]; });
  const ring = spineCurve({ points: knot, closed: true });
  const S = Array.from({ length: 96 }, (_, k) => ring.at(k / 96));
  const F = rmFrames(S, { closed: true });
  const wrap = rmFrames([S[S.length - 1], S[0]], { up: F[F.length - 1].N });
  const ang = (Math.acos(Math.max(-1, Math.min(1, dot(wrap[1].N, F[0].N)))) * 180) / Math.PI;
  assert.ok(ang < 3, `last frame carried over the seam meets the first (${ang.toFixed(2)} deg)`);
  const raw = rmFrames(S, {});
  const rw = rmFrames([S[S.length - 1], S[0]], { up: raw[raw.length - 1].N });
  assert.ok((Math.acos(Math.max(-1, Math.min(1, dot(rw[1].N, raw[0].N)))) * 180) / Math.PI > 5, 'without the seam roll this ring would not meet');
  watertight(build([{ type: 'loft', spine: { points: knot, closed: true }, shape: 'rect', w: 8, h: 3 }]), 'non-planar closed rect ring');
});

test('sweep: off-axis, concave and clockwise custom profiles wind outward and close (straight and L paths, both up modes)', () => {
  const profiles = {
    'off-axis': [[0.64, 0.64], [2.56, 0.64], [2.56, 1.92], [0.64, 1.92]],
    concave: [[-4, -4], [4, -4], [4, -1], [-1, -1], [-1, 4], [-4, 4]],
    clockwise: [[-3, -2], [-3, 2], [3, 2], [3, -2]],
    'off-axis concave': [[2, 2], [8, 2], [8, 4], [4, 4], [4, 8], [2, 8]],
  };
  for (const [name, profile] of Object.entries(profiles)) for (const path of [[[0, 0, 0], [12.8, 0, 0]], [[0, 0, 0], [12.8, 0, 0], [12.8, 9.6, 0]]]) for (const up of [undefined, 'auto']) {
    const what = `${name}, ${path.length - 1} segment(s), up ${up}`;
    const m = build([{ type: 'sweep', path, profile, ...(up ? { up } : {}) }]);
    watertight(m, what);
    assert.equal(inward(m), 0, `${what}: every face winds outward`);
    assert.ok(volume(m) > 0, `${what}: positive volume`);
  }
});
