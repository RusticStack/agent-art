// Y1 joined bodies: several parts become ONE closed solid (robust union of touching, overlapping and coplanar parts
// of different depth), the chamfer runs on the joined solid's outer edges (across the joins), inner corners take one
// fillet facet, source ids stay regions. Neutral made-up shapes only: bars, legs, blocks, a strut, a tube.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { joinSolid, solidReport, selfIntersections, flatFaces } from '../src/model/joinbody.js';
import { normBlueprint, layerParts } from '../src/model/blueprint.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-y1-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const SM = { name: 't', style: 'smooth', class: 'prop', unwrap: false };
const built = (parts) => buildModel({ ...SM, parts }, ctx());
const rect = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d]];
/** A plate drawn in the side plane [z, y] across x0..x1 (metres). */
const plate = (id, pts, x0, x1, extra = {}) => ({ id, type: 'plate', plane: 'zy', grow: 'center', t: x1 - x0, points: pts, at: [(x0 + x1) / 2, 0, 0], color: '#808890', ...extra });
const U = 32; // internal units per metre (smooth)
function volume(m) {
  let v = 0;
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((q) => g.pos[g.idx[t + k] * 3 + q]));
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v / U ** 3;
}
const near = (a, b, e) => Math.abs(a - b) <= e;
const solid = (s, what) => { assert.equal(s.closed, true, `${what}: closed`); assert.equal(s.manifold, true, `${what}: manifold`); assert.equal(s.shells, 1, `${what}: one shell`); assert.equal(s.self_intersections, 0, `${what}: no self-intersection`); };

// a bar, a leg under it (same depth: coplanar side faces, a shared wall) and a deeper block that overlaps the bar's end
const BAR = plate('bar', rect(0, 0.10, 0.40, 0.14), -0.02, 0.02), LEG = plate('leg', rect(0.05, 0, 0.10, 0.10), -0.02, 0.02), BLOCK = plate('block', rect(0.30, 0.06, 0.40, 0.18), -0.035, 0.035);
const V_UNION = 0.40 * 0.04 * 0.04 + 0.05 * 0.10 * 0.04 + 0.10 * 0.12 * 0.07 - 0.10 * 0.04 * 0.04;
const meshes = (...ps) => ps.map((p) => built([p]).mesh);

test('join: touching, coplanar and overlapping parts of different depth become one closed solid with no inner faces', () => {
  const r = joinSolid(meshes(BAR, LEG, BLOCK));
  solid(r.stats, 'union');
  assert.ok(near(volume(r.mesh), V_UNION, V_UNION * 1e-6), `volume ${volume(r.mesh)} = the union's ${V_UNION}`);
  // no seam triangles: the coplanar side faces of bar + leg are one polygon, the whole solid stays tiny
  assert.ok(r.stats.triangles <= 48, `flat faces are re-triangulated (${r.stats.triangles} triangles)`);
  assert.equal(solidReport(r.mesh).triangles, r.stats.triangles);
});

test('chamfer runs on the joined solid: across the join, mitred in the inner corner, stopped at a wall', () => {
  const w = 0.004, r = joinSolid(meshes(BAR, LEG, BLOCK), { chamfer: w * U });
  solid(r.stats, 'chamfered');
  assert.ok(r.stats.chamfered_edges >= 24, `edges chamfered: ${r.stats.chamfered_edges}`);
  const v = volume(r.mesh);
  assert.ok(v < V_UNION && v > V_UNION * 0.9, `the chamfer removes a little volume (${v} of ${V_UNION})`);
  // one chamfer face on the side rim spans the bar-leg join (z 0.05..0.10 is where the leg meets the bar at y 0.10)
  const edges = r.mesh.faces.filter(({ f }) => f.edge);
  assert.ok(edges.length >= 24, 'chamfer faces are tagged edge');
  // the bar's lower outer edge (x = 0.02, y = 0.10) is cut on both sides of the leg, and the leg's vertical edges too
  const A = flatFaces(r.mesh);
  const sharp = A.faces.filter((F) => Math.abs(F.n[0]) > 0.6 && Math.abs(F.n[0]) < 0.8); // 45 deg faces of the side rim
  assert.ok(sharp.length >= 8, 'side rim chamfers');
  // no vertex is left on the original sharp outer rim of the side face (every rim edge was cut)
  let onRim = 0;
  for (const g of r.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (near(Math.abs(g.pos[i]), 0.02 * U, 1e-6) && (near(g.pos[i + 1], 0.14 * U, 1e-6) || near(g.pos[i + 1], 0)) ) onRim++;
  assert.equal(onRim, 0, 'the outer rim corners are chamfered away');
});

test('fillet: every inner corner of the join takes one facet; chamfers then run over it', () => {
  const r0 = joinSolid(meshes(BAR, LEG, BLOCK)), r = joinSolid(meshes(BAR, LEG, BLOCK), { fillet: 0.01 * U });
  solid(r.stats, 'filleted');
  assert.ok(r.stats.fillets >= 4, `fillets: ${r.stats.fillets}`);
  assert.ok(volume(r.mesh) > volume(r0.mesh), 'a fillet adds material in the corner');
  assert.ok(r.mesh.faces.some(({ f }) => f.fillet), 'fillet faces are tagged');
  const both = joinSolid(meshes(BAR, LEG, BLOCK), { fillet: 0.01 * U, chamfer: 0.004 * U });
  solid(both.stats, 'fillet + chamfer');
  assert.ok(both.mesh.faces.some(({ f }) => f.fillet) && both.mesh.faces.some(({ f }) => f.edge));
});

test('a tube through a block and a tilted strut join too (non axis-aligned faces)', () => {
  const tube = { id: 'tube', type: 'cylinder', r: 0.015, h: 0.3, segments: 8, rotate: [90, 0, 0], at: [0, 0.16, 0.2], color: '#808890' };
  const strut = plate('strut', [[0.09, 0.005], [0.11, 0], [0.31, 0.06], [0.31, 0.08]], -0.01, 0.01);
  const r = joinSolid(meshes(BAR, LEG, BLOCK, tube, strut), { chamfer: 0.003 * U, fillet: 0.006 * U });
  solid(r.stats, 'tube + strut');
  assert.equal(selfIntersections(r.mesh), 0);
});

test('body part: members are consumed, lose their own bevel, keep their ids as regions; the reply measures the solid', () => {
  const b = built([{ ...BAR, chamfer: 0.002, tag: 'bar' }, { ...LEG, tag: 'leg' }, { ...BLOCK, tag: 'block', color: '#a05030' }, { type: 'body', id: 'frame', of: ['bar', 'leg', 'block'], chamfer: 0.004, fillet: 0.008 }]);
  const rec = b.parts[3];
  assert.equal(rec.type, 'body');
  solid(rec.join, 'body');
  assert.equal(rec.triangles, b.mesh.triangles);
  for (const i of [0, 1, 2]) { assert.equal(b.parts[i].joined, 3); assert.equal(b.parts[i].triangles, 0); }
  const tags = new Set(b.mesh.faces.map(({ f }) => f.tag));
  for (const t of ['bar', 'leg', 'block']) assert.ok(tags.has(t), `region ${t} stays addressable`);
  assert.equal([...b.mesh.groups.values()].filter((g) => !g.overlay && g.idx.length).length, 1, 'one material by default (the first part\'s)');
  const keep = built([{ ...BAR, tag: 'bar' }, { ...LEG, tag: 'leg' }, { ...BLOCK, tag: 'block', color: '#a05030' }, { type: 'body', id: 'frame', of: ['bar', 'leg', 'block'], chamfer: 0.004, materials: 'keep' }]);
  assert.equal([...keep.mesh.groups.values()].filter((g) => !g.overlay && g.idx.length).length, 2, 'materials:"keep": each region keeps its own');
  solid(keep.parts[3].join, 'keep');
  // a hidden member is left out; a hidden body hides its members
  const hid = built([BAR, { ...LEG, hidden: true }, BLOCK, { type: 'body', of: ['bar', 'leg', 'block'] }]);
  assert.equal(hid.parts[3].join.parts, 2);
  assert.equal(built([BAR, LEG, { type: 'body', of: ['bar', 'leg'], hidden: true }]).mesh.triangles, 0);
  // a cutter that targets a member after the join cuts the body
  const cut = built([BAR, LEG, { type: 'body', id: 'fr', of: ['bar', 'leg'] }, { type: 'box', w: 0.1, h: 0.02, d: 0.1, at: [0, 0.11, 0.2], boolean: 'subtract', target: 'bar' }]);
  assert.ok(volume(cut.mesh) < 0.40 * 0.04 * 0.04 + 0.05 * 0.10 * 0.04 - 1e-6, 'the cut reached the body');
});

test('body part errors name the fix; parts that only touch along an edge are reported', () => {
  assert.throws(() => built([BAR, { type: 'body', of: ['bar', 'nope'] }]), /of "nope" is not a part id, name or tag \(parts: bar\)/);
  assert.throws(() => built([BAR, { type: 'body' }]), /of must list the parts to join/);
  assert.throws(() => built([BAR, LEG, { type: 'body', of: ['bar', 'leg'], chamfer: -1 }]), /chamfer must be a length >= 0/);
  const edge = built([plate('a', rect(0, 0, 0.1, 0.1), -0.02, 0.02), plate('b', rect(0.1, 0.1, 0.2, 0.2), -0.02, 0.02), { type: 'body', of: ['a', 'b'] }]);
  assert.equal(edge.parts[2].join.closed, false);
  assert.match(edge.parts[2].join.notes.join(' '), /touch only along an edge: overlap them a little/);
  const apart = built([plate('a', rect(0, 0, 0.1, 0.1), -0.02, 0.02), plate('b', rect(0.2, 0, 0.3, 0.1), -0.02, 0.02), { type: 'body', of: ['a', 'b'] }]);
  assert.match(apart.parts[2].join.notes.join(' '), /2 separate pieces/);
});

test('blueprint: join:"<body>" on paths (or bodies:[{id, of}]) builds one solid; cuts and staged recesses stay; reply lists the body', () => {
  const paths = [
    { id: 'bar', pts: rect(0, 0.10, 0.40, 0.14), depth: 0.04, join: 'bracket', bevel: 0.002 },
    { id: 'leg', pts: [[0.05, 0], [0.10, 0], [0.13, 0.10], [0.05, 0.10]], depth: 0.04, join: 'bracket', holes: [[[0.065, 0.03], [0.09, 0.03], [0.095, 0.07], [0.065, 0.07]]] },
    { id: 'block', pts: rect(0.30, 0.05, 0.40, 0.19), depth: 0.07, join: 'bracket', staged: { steps: [{ inset: 0.012, depth: 0.006 }] } },
    { id: 'strut', pts: [[0.09, 0.005], [0.11, 0], [0.31, 0.06], [0.31, 0.08]], depth: 0.02, join: 'bracket' },
    { id: 'slot', op: 'cut', pts: rect(0.15, 0.11, 0.25, 0.13), depth: 0.06 },
  ];
  const bp = { units: 'm', bodies: [{ id: 'bracket', chamfer: 0.004, fillet: 0.008 }], views: { side: { paths } } };
  const N = normBlueprint(bp);
  assert.deepEqual(N.bodies[0].of, ['bar', 'leg', 'block', 'strut']);
  const L = layerParts(N, 'side');
  const body = L.parts.at(-1);
  assert.equal(body.type, 'body');
  assert.deepEqual(body.of, ['bar', 'leg', 'block', 'strut']);
  assert.equal(L.counts.bodies, 1);
  E.run('model_blueprint', { name: 'y1bp', blueprint: bp, sheet: false });
  const r = E.run('model_build_layers', { name: 'y1bp' });
  assert.equal(r.bodies.length, 1);
  const s = r.bodies[0];
  assert.equal(s.id, 'bracket'); assert.equal(s.parts, 4); assert.equal(s.closed, true); assert.equal(s.self_intersections, 0);
  assert.ok(s.chamfered_edges > 30 && s.fillets > 4);
  // the same drawing without the body is the old separate plates: more shells, each with its own bevel
  const loose = { units: 'm', views: { side: { paths: paths.map(({ join: _j, ...p }) => p) } } };
  assert.equal(normBlueprint(loose).bodies, undefined);
  // a body with no chamfer of its own takes the largest bevel of its paths
  assert.equal(layerParts(normBlueprint({ ...bp, bodies: undefined }), 'side').parts.at(-1).chamfer, 0.002);
  // paths that ask for their own material keep it as a region of the body (materials:"one" or a body material overrides)
  const two = (b) => layerParts(normBlueprint({ units: 'm', bodies: [{ id: 'bracket', ...b }], views: { side: { paths: paths.map((p) => (p.id === 'leg' ? { ...p, material: 'rubber' } : p)) } } }), 'side').parts.at(-1);
  assert.equal(two({}).materials, 'keep');
  assert.equal(two({ materials: 'one' }).materials, undefined);
  assert.equal(two({ material: 'core' }).materials, undefined);
  assert.equal(body.materials, undefined);
  // of:[..] in the bodies list is the same as join on the paths
  const viaOf = normBlueprint({ units: 'm', bodies: { bracket: { of: ['bar', 'leg'] } }, views: { side: { paths: paths.map(({ join: _j, ...p }) => p) } } });
  assert.deepEqual(viaOf.bodies[0].of, ['bar', 'leg']);
  assert.throws(() => normBlueprint({ ...bp, bodies: [{ id: 'bracket', of: ['slot'] }] }), /of "slot" is not an add path/);
  assert.throws(() => normBlueprint({ ...bp, bodies: [{ id: 'bar', of: ['leg'] }] }), /a path has this id too/);
  assert.throws(() => normBlueprint({ ...bp, bodies: [{ id: 'bracket', bevel: 1 }] }), /unknown bevel \(a body takes id, of, chamfer/);
  assert.throws(() => normBlueprint({ units: 'm', views: { side: { paths: [{ ...paths[4], join: 'x' }] } } }), /join names the body this add path becomes part of/);
});

test('joined bodies are deterministic', () => {
  const run = () => { const r = joinSolid(meshes(BAR, LEG, BLOCK), { chamfer: 0.004 * U, fillet: 0.008 * U }); return JSON.stringify([...r.mesh.groups.values()].map((g) => [g.pos, g.idx])); };
  assert.equal(run(), run());
});

// ---------- item 2: a limb (centrelines with a section that changes along them) ----------
const limbOf = (p) => built([{ type: 'limb', color: '#808890', ...p }]);
const LOOP = [[0, 0.16], [0.30, 0.16], [0.30, 0.02], [0.10, 0], [0, 0.16]];

test('limb: an open bend is one mitred solid whose volume is section x length', () => {
  const b = limbOf({ path: [[0, 0], [0.2, 0], [0.2, 0.1]], w: 0.03, h: 0.02, blend: 'sharp' });
  solid(solidReport(b.mesh), 'L');
  assert.ok(near(volume(b.mesh), 0.03 * 0.02 * 0.3, 1e-9), `volume ${volume(b.mesh)}`);
  const bb = b.mesh.bounds();
  assert.ok(near((bb.max[0] - bb.min[0]) / U, 0.03, 1e-9), 'w is the width across the drawing');
  // blend "facet" (the default) fills the inner corner with one facet
  const f = limbOf({ path: [[0, 0], [0.2, 0], [0.2, 0.1]], w: 0.03, h: 0.02, r: 0.01 });
  assert.ok(volume(f.mesh) > volume(b.mesh) && f.mesh.faces.some(({ f: x }) => x.fillet));
  solid(solidReport(f.mesh), 'L facet');
});

test('limb: a closed loop with section_at thickens along its length; branches (Y, T, a stub with its own section) are one mass', () => {
  const thin = limbOf({ path: LOOP, w: 0.022, h: 0.018, chamfer: 0.004, blend: 'sharp' });
  const sec = [{ t: 0, h: 0.04, w: 0.04 }, { t: 0.3, h: 0.018, w: 0.022 }, { t: 0.44, h: 0.03, w: 0.05 }, { t: 0.62, h: 0.03, w: 0.05 }, { t: 0.8, h: 0.016, w: 0.02 }, { t: 1, h: 0.04, w: 0.04 }];
  const thick = limbOf({ path: LOOP, w: 0.022, h: 0.018, chamfer: 0.004, section_at: sec, r: 0.012, corner: 0.004 });
  solid(solidReport(thin.mesh), 'loop'); solid(solidReport(thick.mesh), 'loop with sections');
  assert.ok(volume(thick.mesh) > volume(thin.mesh) * 1.3, 'the sections add mass');
  const bb = thick.mesh.bounds();
  assert.ok(near((bb.max[0] - bb.min[0]) / U, 0.05, 1e-6), 'the widest section sets the width');
  assert.match(thick.parts[0].notes[0], /limb: one solid, \d+ triangles, closed true, self-intersections 0/);
  for (const paths of [[[[0, 0], [0.2, 0]], [[0.2, 0], [0.3, 0.08]], [[0.2, 0], [0.3, -0.08]]], [[[0, 0], [0.3, 0]], [[0.15, 0], [0.15, -0.1]]], [LOOP, { pts: [[0.30, 0.09], [0.37, 0.09]], w: 0.03, h: 0.05 }]]) solid(solidReport(limbOf({ paths, w: 0.03, h: 0.02, corner: 0.003 }).mesh), 'branch');
  assert.throws(() => limbOf({ path: [[0, 0]], w: 0.03, h: 0.02 }), /path must be a centreline/);
  assert.throws(() => limbOf({ path: LOOP, w: 0.03, h: 0.02, section_at: [{ t: 2 }] }), /section_at\[0\] needs t 0..1/);
  assert.throws(() => limbOf({ path: LOOP, w: 0.03, h: 0.02, blend: 'soft' }), /blend must be "facet"/);
});

test('blueprint limb path: built from a side drawing plus widths, and it joins a body', () => {
  const bp = { units: 'm', bodies: [{ id: 'rear', chamfer: 0.003, fillet: 0.006 }], views: { side: { paths: [
    { id: 'frame', join: 'rear', limb: { path: LOOP, w: 0.03, h: 0.02, chamfer: 0.004, section_at: [{ t: 0.44, h: 0.03, w: 0.05 }, { t: 0.62, h: 0.03, w: 0.05 }] } },
    { id: 'mount', pts: rect(0.305, 0.04, 0.335, 0.15), depth: 0.04, join: 'rear' },
  ] } } };
  const N = normBlueprint(bp), L = layerParts(N, 'side');
  assert.equal(L.parts[0].type, 'limb');
  assert.equal(L.parts[0].plane, 'zy');
  assert.deepEqual(N.views.side[0].depth, [-0.025, 0.025]);
  E.run('model_blueprint', { name: 'y1frame', blueprint: bp, sheet: false });
  const r = E.run('model_build_layers', { name: 'y1frame' });
  assert.equal(r.bodies[0].closed, true); assert.equal(r.bodies[0].self_intersections, 0); assert.equal(r.bodies[0].parts, 2);
  assert.throws(() => normBlueprint({ units: 'm', views: { side: { paths: [{ id: 'f', limb: { w: 1 } }] } } }), /limb is for add paths: limb:\{path/);
});

// ---------- item 6: the review pushes toward bodies ----------
test('build_layers names loose parts that touch with the call that joins them, and warns of a plate stack', async () => {
  const { bodyReview } = await import('../src/model/bodyreview.js');
  const { helpText } = await import('../src/docs.js');
  const paths = [
    { id: 'rail', pts: rect(0, 0.10, 0.40, 0.12), depth: 0.02, bevel: 0.002 },
    { id: 'post', pts: rect(0.05, 0, 0.07, 0.10), depth: 0.02 },
    { id: 'brace', pts: rect(0.30, 0, 0.32, 0.10), depth: 0.02 },
    { id: 'foot', pts: rect(0, -0.01, 0.40, 0.0), depth: 0.03 },
    { id: 'far', pts: rect(0.6, 0.3, 0.9, 0.31), depth: 0.02 },
  ];
  const bp = { units: 'm', views: { side: { paths } } };
  const rv = bodyReview(normBlueprint(bp));
  assert.match(rv.loose_parts, /5 of 5 parts are in no body; 4 of them touch another loose part/);
  assert.equal(rv.join_hint.length, 1);
  assert.equal(rv.join_hint[0].parts, 4);
  assert.match(rv.join_hint[0].call, /patch:\{put:\{bodies:\[\{id:"body_1", of:\["rail","post","brace","foot"\], chamfer:0.002, fillet:0.004\}\]\}\}/);
  assert.match(rv.plate_stack, /plate stack: 5 of 5 parts are loose extrusions thinner than 25 % of their length\. Bodies first, parts second/);
  // the reply of build_layers carries it, and the named call makes the body
  E.run('model_blueprint', { name: 'y1rev', blueprint: bp, sheet: false });
  const r0 = E.run('model_build_layers', { name: 'y1rev' });
  assert.ok(r0.join_hint && r0.plate_stack && !r0.bodies);
  E.run('model_blueprint', { name: 'y1rev', sheet: false, patch: { put: { bodies: [{ id: 'body_1', of: ['rail', 'post', 'brace', 'foot'], chamfer: 0.002, fillet: 0.004 }] } } });
  const r1 = E.run('model_build_layers', { name: 'y1rev' });
  assert.equal(r1.bodies[0].closed, true); assert.equal(r1.bodies[0].parts, 4); assert.equal(r1.bodies[0].self_intersections, 0);
  assert.equal(r1.join_hint, undefined);
  assert.equal(r1.plate_stack, undefined, 'joined parts are no plate stack');
  // help: bodies first, parts second, with the worked example
  const h = helpText({ topic: '3d', section: 'blueprint' });
  assert.match(h, /bodies first, parts second/i);
  assert.match(h, /join:"stock"/);
  assert.match(h, /section_at/);
});

// ---------- item 4: both sides ----------
test('sides:"both" mirrors one-sided parts to the far side; the review counts detail per side and names the fix', async () => {
  const { sidesReview } = await import('../src/model/bodyreview.js');
  const paths = [
    { id: 'core', pts: rect(0, 0, 0.4, 0.1), depth: 0.04 },
    { id: 'rib_a', pts: rect(0.05, 0.02, 0.10, 0.08), x: [0.02, 0.026] },
    { id: 'rib_b', pts: rect(0.15, 0.02, 0.20, 0.08), x: [0.02, 0.026] },
    { id: 'rib_c', pts: rect(0.25, 0.02, 0.30, 0.08), x: [0.02, 0.026] },
    { id: 'lever', pts: rect(0.32, 0.03, 0.36, 0.05), x: [0.02, 0.03], side: 'near' },
  ];
  const one = normBlueprint({ units: 'm', views: { side: { paths: paths.map(({ side: _s, ...p }) => p) } } });
  assert.equal(one.views.side.filter((p) => p.mirror).length, 0, 'as before: nothing is mirrored unless asked');
  const rv = sidesReview(one).sides;
  assert.equal(rv.plus_x, 4); assert.equal(rv.minus_x, 0); assert.equal(rv.centred, 1);
  assert.match(rv.hint, /the -x side carries 0 of the 4 one-sided parts.*patch:\{put:\{sides:"both"\}\}/);
  const both = normBlueprint({ units: 'm', sides: 'both', views: { side: { paths } } });
  assert.deepEqual(both.views.side.map((p) => p.mirror), [false, true, true, true, false], 'ribs mirrored; the centred core and the side:"near" lever are not');
  const rb = sidesReview(both).sides;
  assert.equal(rb.plus_x, 4); assert.equal(rb.minus_x, 3); assert.equal(rb.hint, undefined);
  // built: the far side is real geometry (the model reaches as far to -x as to +x)
  E.run('model_blueprint', { name: 'y1sides', blueprint: { units: 'm', sides: 'both', views: { side: { paths } } }, sheet: false });
  const r = E.run('model_build_layers', { name: 'y1sides' });
  assert.equal(r.sides.minus_x, 3);
  assert.ok(near(r.size_m[0], 0.056, 1e-6), `width ${r.size_m[0]} spans both sides`);
  assert.throws(() => normBlueprint({ units: 'm', sides: 'all', views: { side: { paths } } }), /blueprint sides must be "both"/);
});
