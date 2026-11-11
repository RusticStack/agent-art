// P1.4: hull v2 on the shared spine / frames: body presets, camber and bent spines, asymmetric plans
// and section quadrants, rounded section points (the P1.3 follow-up), branches fused into one closed
// surface, on_hull on bent hulls and branches, and grooves / shells / openings still working. Every
// test fails on the base commit (none of these options existed; rounded hull sections were refused).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { hullSurface, hullPlacement, hullBranches, makeSection, HULL_PRESETS } from '../src/hull.js';
import { expandDef } from '../src/kitparts.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-hull2-')) });
const built = (parts) => buildModel({ name: 't', parts }, { tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const build = (parts) => built(parts).mesh;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const watertight = (mesh, what) => { const s = manifoldStats(mesh); assert.deepEqual([s.open, s.nonManifold, s.flipped], [0, 0, 0], `${what}: closed, manifold, consistent winding (${JSON.stringify(s)})`); };
function volume(mesh) {
  let v = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
    v += dot(p[0], [p[1][1] * p[2][2] - p[1][2] * p[2][1], p[1][2] * p[2][0] - p[1][0] * p[2][2], p[1][0] * p[2][1] - p[1][1] * p[2][0]]) / 6;
  }
  return v;
}

test('presets: every body preset builds closed, widest at max_at, reports its numbers', () => {
  for (const name of Object.keys(HULL_PRESETS)) {
    const r = built([{ type: 'hull', length: 288, width: 72, height: 48, profile: name }]);
    watertight(r.mesh, name);
    assert.ok(volume(r.mesh) > 0, `${name}: outward`);
    const b = r.parts[0].body;
    assert.equal(b.preset, name);
    assert.equal(b.length_m, 9);
    assert.ok(Math.abs(b.max_section_m[0] - 72 / 32) < 1e-3 && Math.abs(b.max_section_m[1] - 48 / 32) < 1e-3, `${name}: max section = width x height (${b.max_section_m})`);
    assert.equal(b.watertight, true);
  }
  const S = hullSurface({ length: 200, width: 60, height: 40, profile: 'teardrop', max_at: 0.3 });
  const w = (t) => S.extentAt(t).w;
  assert.ok(Math.abs(w(0.3) - 30) < 1e-6 && w(0.1) < 30 && w(0.6) < 30, 'widest at max_at');
  assert.throws(() => hullSurface({ profile: 'banana' }), /not a body preset \(teardrop\|pod\|bullet\|cylinder\|wedge\|box_soft\|lifting_body\)/);
  assert.throws(() => hullSurface({ profile: 'pod', nose: 'sharp' }), /hull nose must be pointed\|round\|blunt\|flat/);
});

test('presets: nose / tail shapes, belly flatness and nose height change the body as asked', () => {
  const tip = (nose) => hullSurface({ length: 200, width: 60, height: 40, profile: 'pod', nose }).extentAt(0.99).w;
  assert.ok(tip('pointed') < tip('round') && tip('round') < tip('blunt') && tip('blunt') < tip('flat'), 'pointed < round < blunt < flat near the nose');
  const S0 = hullSurface({ length: 200, width: 60, height: 40, profile: 'pod', belly: 0 }), S1 = hullSurface({ length: 200, width: 60, height: 40, profile: 'pod', belly: 1 });
  // flat belly: the keel stays lower toward the ends, and the bottom of the section is flatter
  assert.ok(S1.extentAt(0.15).bottom < S0.extentAt(0.15).bottom, 'flat belly runs lower');
  const flatness = (S) => S.sectionAt(0.5, 0.42)[1];
  assert.ok(flatness(S1) < flatness(S0) - 0.05, 'flatter bottom quadrant');
  const low = hullSurface({ length: 200, width: 60, height: 40, profile: 'pod', nose_y: -0.8 }), mid = hullSurface({ length: 200, width: 60, height: 40, profile: 'pod' });
  const yc = (S) => { const e = S.extentAt(0.97); return (e.top + e.bottom) / 2; };
  assert.ok(yc(low) < yc(mid) - 5, 'nose_y lowers the tip');
  // explicit plan / sections still win over the preset
  const own = hullSurface({ length: 200, width: 60, height: 40, profile: 'pod', plan: [[0, 5], [1, 5]] });
  assert.equal(own.extentAt(0.5).w, 5);
});

test('camber and spine: the centreline bends, the hull stays closed, v2 reply', () => {
  const r = built([{ type: 'hull', length: 288, width: 72, height: 56, profile: 'teardrop', belly: 0.8, camber: 16, panel_lines: { rings: [0.4, 0.7] } }]);
  watertight(r.mesh, 'cambered fuselage with grooves');
  const S = hullSurface({ length: 288, width: 72, height: 56, profile: 'teardrop', belly: 0.8, camber: 16 });
  assert.ok(S.bent);
  assert.ok(Math.abs(S.centre(0.5)[1] - (S.extentAt(0.5).top + S.extentAt(0.5).bottom) / 2 - 16) < 0.5, 'mid-length centre raised by the camber');
  const ax = S.axis(0.1), ax2 = S.axis(0.9);
  assert.ok(ax[1] > 0.05 && ax2[1] < -0.05, 'the axis climbs at the tail and dips at the nose');
  assert.ok(S.L > 288, 'length = the bent spine arc');
  const bent = built([{ type: 'hull', spine: [[0, 0, -150], [30, 20, 0], [0, 0, 150]], width: 60, height: 40 }]);
  watertight(bent.mesh, 'spine hull');
  assert.ok(bent.mesh.bounds().max[0] > 50, 'bent sideways');
});

test('asymmetric: plan_left and per-quadrant section exponents', () => {
  const r = built([{ type: 'hull', length: 200, width: 60, height: 40, plan_left: [[0, 10], [0.5, 15], [1, 2]], sections: [[0, { n_top: 2, n_bottom: 8, n_left: 4 }]] }]);
  watertight(r.mesh, 'asymmetric hull');
  const b = r.mesh.bounds();
  assert.ok(b.max[0] > 29 && b.min[0] > -15.5 && b.min[0] < -14, `+x side 30, -x side 15 (${b.min[0]}..${b.max[0]})`);
  const sec = makeSection({ n_top: 2, n_bottom: 8, n_left: 4 });
  const at = (u) => sec.at(u);
  assert.ok(Math.abs(at(0.125)[0] - Math.SQRT1_2) < 1e-9, '+x top quadrant round (n 2)');
  assert.ok(at(0.875)[0] < -0.8, '-x top quadrant boxy (n 4)');
  assert.ok(at(0.375)[0] > 0.9, 'bottom quadrants flat (n 8)');
  assert.equal(r.parts[0].body.watertight, true);
});

test('rounded hull section points (the P1.3 follow-up): closed, creases only at sharp corners', () => {
  const r = built([{ type: 'hull', section: { points: [[0, 1], [1, 1, 0.4], [1, -1], [-1, -1], [-1, 1, 0.4]] } }]);
  watertight(r.mesh, 'rounded section');
  const sec = makeSection({ points: [[0, 1], [1, 1, 0.4], [1, -1], [-1, -1], [-1, 1, 0.4]] });
  assert.equal(sec.corners.length, 2, 'the two sharp bottom corners are creases; the rounded top corners are not');
  const plain = makeSection({ points: [[0, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]] });
  assert.equal(plain.corners.length, 4, 'plain points: every corner a crease (unchanged)');
  assert.throws(() => makeSection({ points: [[0, 1], [1, 1, 0.3], [1, -1], [-1, -1]], chamfer: 0.2 }), /either chamfer or rounded points/);
});

test('branches: twin booms fused into one closed surface; join:none keeps separate bodies; on_hull on a branch', () => {
  const def = { type: 'hull', id: 'pod', length: 200, width: 50, height: 40, profile: 'pod', branches: [{ length: 260, width: 24, height: 24, profile: 'cylinder', at: [40, 15, -20], mirror: 'x' }] };
  const r = built([def]);
  watertight(r.mesh, 'pod + two booms');
  assert.ok(volume(r.mesh) > 0);
  assert.equal(r.parts[0].body.branches, 2);
  const b = r.mesh.bounds();
  assert.ok(b.max[0] > 51 && b.min[0] < -51 && b.min[2] < -149, 'booms out to +-52, back to -150');
  const none = build([{ ...def, branches: [{ ...def.branches[0], join: 'none' }] }]);
  assert.ok(manifoldStats(none).nonManifold === 0 && none.triangles < r.mesh.triangles * 2, 'join none: just the bodies');
  const L = hullBranches(def);
  assert.deepEqual(L.map((x) => x.k), [0, '0m']);
  // a part on the mirrored boom: on its surface (top centre, mid-length)
  const pl = hullPlacement(def, { branch: 1, t: 0.5, u: 0 });
  assert.ok(Math.abs(pl.pos[0] + 40) < 1e-6 && Math.abs(pl.pos[1] - 39) < 0.5 && Math.abs(pl.pos[2] + 20) < 1e-6, `on the -x boom top (${pl.pos})`);
  assert.ok(pl.n[1] > 0.99, 'normal up');
  const ex = expandDef({ parts: [def, { type: 'box', w: 6, h: 4, d: 10, on_hull: { hull: 'pod', branch: 1, t: 0.5, u: 0 } }] });
  assert.ok(Math.abs(ex.parts[1].at[0] + 40) < 1e-6, 'expandDef places it there');
  assert.throws(() => hullPlacement(def, { branch: 5, t: 0.5, u: 0 }), /not a branch of that hull \(0\.\.1/);
  assert.throws(() => build([{ ...def, branches: [{ length: 10, mirror: 'y' }] }]), /mirror must be "x"/);
});

test('on_hull on a bent v2 hull: on the surface, normal outward, fwd along the bent axis', () => {
  const H = { type: 'hull', id: 'body', length: 288, width: 72, height: 56, profile: 'teardrop', camber: 20 };
  const S = hullSurface(H);
  for (const [t, u] of [[0.2, 0], [0.5, 0.25], [0.8, 0.6]]) {
    const pl = hullPlacement(H, { t, u });
    const p = S.point(t, u);
    assert.ok(Math.hypot(pl.pos[0] - p[0], pl.pos[1] - p[1], pl.pos[2] - p[2]) < 1e-9, 'on the surface');
    assert.ok(dot(pl.n, [pl.pos[0] - S.centre(t)[0], pl.pos[1] - S.centre(t)[1], pl.pos[2] - S.centre(t)[2]]) > 0, 'outward');
    assert.ok(dot(pl.fwd, S.axis(t)) > 0.9, 'fwd follows the spine');
    assert.ok(Math.abs(dot(pl.n, pl.fwd)) < 1e-9, 'fwd in the tangent plane');
  }
  // a canopy assembly on it builds
  const r = built([H, { type: 'canopy', on_hull: { hull: 'body', t: 0.72, u: 0 } }]);
  assert.ok(r.parts.length > 2);
});

test('bent hulls keep shells, openings and interiors working', () => {
  const sh = build([{ type: 'hull', length: 320, width: 96, height: 64, camber: 20, shell: 4 }]);
  watertight(sh, 'shelled bent hull (outer + inner skin)');
  const op = built([{ type: 'hull', length: 320, width: 96, height: 64, camber: 20, shell: 4, openings: [{ t: [0.4, 0.5], u: [0.2, 0.3] }] }]);
  const s = manifoldStats(op.mesh);
  assert.equal(s.open, 0, 'opening rims join the two skins');
  const S = hullSurface({ length: 320, width: 96, height: 64, camber: 20 });
  assert.ok(S.halfWidthAt(0.5, 32) > 40, 'halfWidthAt in section coordinates');
});

test('old hulls are untouched: no v2 fields, no body reply, same surface as before', () => {
  const r = built([{ type: 'hull', length: 320, width: 96, height: 48 }]);
  assert.equal(r.parts[0].body, undefined, 'reply unchanged for a hull without v2 options');
  const S = hullSurface({ length: 320, width: 96, height: 48 });
  assert.equal(S.v2, undefined);
  const p = S.point(0.5, 0.25);
  assert.ok(Math.abs(p[0] - 48) < 1e-9 && p[2] === 0, 'straight along z, x = half width at the side');
  const fw = S.frame(0.5, 0).fwd;
  assert.ok(fw[0] === 0 && fw[2] > 0.99, 'fwd toward +z (the nose), in the tangent plane');
});

// ---------- P1.4 review fixes ----------
import { innerSection, deckHalfWidth, bulkhead } from '../src/walk.js';
import { cofactor } from '../src/model/math.js';

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Ray parity along +x (jittered): is p inside the closed triangle soup? */
function inside(p, mesh) {
  const d = [1, 0.000123, 0.000456];
  let c = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const [a, b, cc] = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
    const e1 = sub3(b, a), e2 = sub3(cc, a), h = cross3(d, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const f = 1 / det, s = sub3(p, a), u = f * dot(s, h); if (u < 0 || u > 1) continue;
    const q = cross3(s, e1), v = f * dot(d, q); if (v < 0 || u + v > 1) continue;
    if (f * dot(e2, q) > 0) c++;
  }
  return c % 2 === 1;
}

test('review 3: interiors: a straight hull keeps every room vertex inside the skin; bent hulls are refused, never fitted wrong', () => {
  const run = (hullDef) => {
    const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-hull2i-')) });
    e.run('model_create', { name: 's', unwrap: false, parts: [{ type: 'hull', id: 'hull', ...hullDef }] });
    return () => e.run('model_generate', { kind: 'interior', name: 's_int', hull: 's', seed: 2, merge: false }) && JSON.parse(fs.readFileSync(path.join(e.home, 'models', 's_int.json'), 'utf8')).parts;
  };
  const parts = run({ length: 640, width: 192, height: 128 })();
  const inner = build(parts.filter((p) => p.type !== 'light')), outer = build([{ type: 'hull', length: 640, width: 192, height: 128 }]);
  const P = new Map();
  for (const g of inner.groups.values()) for (let i = 0; i < g.pos.length; i += 3) P.set(`${g.pos[i].toFixed(2)},${g.pos[i + 1].toFixed(2)},${g.pos[i + 2].toFixed(2)}`, [g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
  const out = [...P.values()].filter((p) => !inside(p, outer)).length;
  assert.equal(out, 0, `straight hull: ${out} of ${P.size} interior vertices outside the skin`);
  for (const h of [{ length: 640, width: 192, height: 128, camber: 40 }, { length: 640, width: 192, height: 128, camber: 80 }, { width: 192, height: 128, spine: [[0, 0, -320], [60, 0, 0], [0, 0, 320]] }]) {
    assert.throws(run(h), /interior: bent hulls \(camber or spine\) are not supported yet/);
  }
  const bent = { type: 'hull', length: 640, width: 192, height: 128, camber: 40, shell: 4 };
  for (const f of [() => innerSection(bent, 0.5), () => deckHalfWidth(bent, 0.3, 0.6, 20, 80), () => bulkhead(bent, 0.5)]) assert.throws(f, /interior \/ walk_check: bent hulls/);
});

test('review 4: on_hull on a scaled branch: the normal is the true surface normal (inverse transpose)', () => {
  for (const scale of [[1, 3, 1], [3, 1, 1]]) {
    const def = { type: 'hull', length: 200, width: 50, height: 40, branches: [{ length: 120, width: 20, height: 20, profile: 'pod', at: [60, 10, 0], scale }] };
    const B = hullBranches(def)[0], S = hullSurface(B.def), M = B.M;
    const ap = (p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
    for (const [t, u] of [[0.5, 0.125], [0.3, 0.3], [0.6, 0.85]]) {
      const e = 1e-4, du = sub3(ap(S.point(t, u + e)), ap(S.point(t, u - e))), dt = sub3(ap(S.point(t + e, u)), ap(S.point(t - e, u)));
      let n = cross3(dt, du); const l = Math.hypot(...n); n = n.map((x) => x / l);
      const pl = hullPlacement(def, { branch: 0, t, u });
      const ang = (Math.acos(Math.min(1, Math.abs(dot(n, pl.n)))) * 180) / Math.PI;
      assert.ok(ang < 0.5, `scale ${scale} at t ${t} u ${u}: normal off by ${ang.toFixed(3)} deg`);
    }
  }
  assert.ok(Array.isArray(cofactor([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])));
});

test('review 8: misspelt hull v2 and branch options name the nearest one; other unknown hull keys stay silent', () => {
  assert.throws(() => build([{ type: 'hull', length: 200, cambr: 10 }]), /unknown option "cambr" on hull \(did you mean "camber"\?\)/);
  assert.throws(() => build([{ type: 'hull', length: 200, branches: [{ length: 50, mirorr: 'x' }] }]), /branches\[0\]: unknown option "mirorr".*did you mean "mirror"/);
  assert.doesNotThrow(() => build([{ type: 'hull', length: 200, livery_note: 'kept' }]), 'unrelated unknown keys on an old hull: unchanged behaviour');
});

test('review 9: a branch that misses the body or hides inside it is named; watertight per body', () => {
  const det = built([{ type: 'hull', length: 288, width: 60, height: 44, profile: 'teardrop', branches: [{ length: 120, width: 20, height: 20, profile: 'pod', at: [60, 0, 0] }] }]);
  assert.ok(det.parts[0].notes.some((n) => /branch 0 does not touch the body: it is a separate closed body/.test(n)));
  assert.deepEqual(det.parts[0].body.bodies.map((b) => b.watertight), [true, true]);
  const hid = built([{ type: 'hull', length: 288, width: 60, height: 44, profile: 'teardrop', branches: [{ length: 60, width: 10, height: 10, profile: 'pod', at: [0, 15, 0] }] }]);
  assert.ok(hid.parts[0].notes.some((n) => /branch 0 is inside the body: it is hidden/.test(n)), JSON.stringify(hid.parts[0].notes));
});

test('review 11: the wedge preset closes at extreme legal parameters', () => {
  const r = built([{ type: 'hull', length: 400, width: 10, height: 120, profile: 'wedge', max_at: 0.05, belly: 1, nose: 'pointed', tail: 'pointed', nose_y: 1, tail_y: -1, plateau: 0.9 }]);
  watertight(r.mesh, 'extreme wedge');
  for (const name of Object.keys(HULL_PRESETS)) for (const [max_at, plateau] of [[0.05, 0.9], [0.95, 0], [0.5, 0.9]]) watertight(build([{ type: 'hull', length: 300, width: 12, height: 90, profile: name, max_at, plateau, belly: 1, nose_y: -1, tail_y: 1 }]), `${name} max_at ${max_at} plateau ${plateau}`);
});

test('review 5: hull spine with length or camber is an error with the fix', () => {
  assert.throws(() => build([{ type: 'hull', length: 600, width: 40, height: 30, spine: [[0, 0, -100], [0, 20, 0], [0, 0, 100]] }]), /either spine .* or length/);
  assert.throws(() => build([{ type: 'hull', camber: 10, spine: [[0, 0, -100], [0, 20, 0], [0, 0, 100]] }]), /camber bows a straight hull/);
});
