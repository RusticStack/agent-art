// Z1 (L11): wrap_decal lays a decal on the BUILT parts: over chamfers, round the silhouette of a curved part, and across
// several parts or a joined body. Neutral made-up shapes only: a chamfered block, a prism, two blocks, a bar with a leg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { wrapDecal, hostTriangles } from '../src/model/decalwrap.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-z1-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const SM = { name: 't', style: 'smooth', class: 'prop', unwrap: false };
const built = (parts) => buildModel({ ...SM, parts }, ctx());
const U = 32; // internal units per metre (smooth)
const rect = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d]];
const STRIPE = { shapes: [{ pts: rect(0, 0, 1, 1), color: '#c8372d' }], px: [64, 64] };
/** The decal faces of a build: [{P:[..points, metres], n, uv}] per triangle. */
function decalTris(r, i) {
  const out = [];
  for (const g of r.mesh.groups.values()) if (g.faces) for (const f of g.faces) if (f.wrapdecal && (i === undefined || f.hp === i)) {
    for (let q = f.i; q < f.i + f.ic; q += 3) out.push({ P: [0, 1, 2].map((k) => [0, 1, 2].map((c) => g.pos[g.idx[q + k] * 3 + c] / U)), uv: [0, 1, 2].map((k) => [g.uv[g.idx[q + k] * 2], g.uv[g.idx[q + k] * 2 + 1]]), n: f.n, tex: g.tex });
  }
  return out;
}
const shift = (r, p) => p.map((v, k) => v - r.shift[k] / U);

test('L11 before: a view-axis decal quad stays flat; it cannot reach the chamfers of the block under it', () => {
  // the limit as it was: bp_decal is one quad (or a grid along the view axis) on one host face
  const r = built([{ id: 'block', type: 'plate', plane: 'xz', grow: 'center', t: 0.04, points: rect(-0.1, -0.05, 0.1, 0.05), chamfer: 0.012, at: [0, 0.02, 0], color: '#8a9098' },
    { type: 'bp_decal', plane: 'xz', size: [0.3, 0.03], ...STRIPE, at: [0, 0.0402, 0] }]);
  const g = [...r.mesh.groups.values()].find((x) => x.tex.decal);
  const ys = new Set(); for (let i = 1; i < g.pos.length; i += 3) ys.add(Math.round(g.pos[i] * 1e3));
  assert.equal(ys.size, 1, 'the old decal is a flat sheet: it hangs in the air past the chamfer');
});

test('L11: a projected wrap_decal follows the top and the chamfer faces of a chamfered block, and stops at the angle limit', () => {
  const block = { id: 'block', type: 'plate', plane: 'xz', grow: 'center', t: 0.04, points: rect(-0.1, -0.05, 0.1, 0.05), chamfer: 0.012, at: [0, 0.02, 0], color: '#8a9098' };
  const dec = { type: 'wrap_decal', at: [0, 0.04, 0], read_from: [0, 1, 0], up: [0, 0, -1], size: [0.3, 0.03], ...STRIPE };
  const r = built([block, dec]);
  const T = decalTris(r);
  assert.ok(T.length >= 6, `pieces: ${T.length}`);
  const slanted = T.filter((t) => t.n[1] < 0.99 && t.n[1] > 0.3), top = T.filter((t) => t.n[1] > 0.99), walls = T.filter((t) => t.n[1] < 0.1);
  assert.ok(top.length && slanted.length, `top ${top.length}, chamfer ${slanted.length}`);
  assert.equal(walls.length, 0, 'the vertical walls are steeper than the angle limit: left bare');
  // every decal corner lies 0.15 mm off the block (top at y 0.04; the chamfer runs down to y 0.028 at x +-0.1)
  for (const t of T) for (const p0 of t.P) {
    const p = shift(r, p0), onTop = Math.abs(p[1] - 0.04) < 0.0003 && Math.abs(p[0]) <= 0.0885, d = (Math.abs(p[0]) - 0.088) + (p[1] - 0.04); // chamfer plane |x| + y = 0.128
    assert.ok(onTop || Math.abs(d) < 0.0004, `corner on the block: ${p.map((v) => v.toFixed(4))}`);
  }
  const xs = T.flatMap((t) => t.P.map((p) => shift(r, p)[0]));
  assert.ok(Math.max(...xs) > 0.099 && Math.min(...xs) < -0.099, 'it runs down both chamfers to the wall');
  const rec = r.parts[1].wrap;
  assert.ok(rec.covered > 0.6 && rec.covered < 0.7, `the share of the 0.3 m decal that landed on the 0.2 m block: ${rec.covered}`);
  assert.equal(rec.hosts, 1);
  assert.equal(JSON.stringify(decalTris(built([block, dec]))), JSON.stringify(T), 'deterministic');
});

test('L11: wrap "up" bends a stripe round a prism past the silhouette at its true width (arc length)', () => {
  // an 8-sided post, radius 0.05 m: perimeter 16 r sin(pi / 8) = 0.3061 m. A stripe 0.2296 m long = three quarters of the way round
  const R = 0.05, per = 16 * R * Math.sin(Math.PI / 8);
  const post = { id: 'post', type: 'cylinder', r: R, h: 0.2, segments: 8, at: [0, 0, 0], color: '#8a9098', normals: 'flat' };
  const dec = { type: 'wrap_decal', at: [R, 0.1, 0], read_from: [1, 0, 0], size: [per * 0.75, 0.04], wrap: 'up', ...STRIPE };
  const r = built([post, dec]);
  const T = decalTris(r), rec = r.parts[1].wrap;
  assert.ok(Math.abs(rec.girth_m - per) < per * 0.01, `measured girth ${rec.girth_m} m against ${per.toFixed(4)} m`);
  assert.ok(rec.covered > 0.985 && rec.covered < 1.015, `the whole stripe landed: ${rec.covered}`);
  const ang = T.flatMap((t) => t.P.map((p) => { const q = shift(r, p); return (Math.atan2(q[2], q[0]) * 180) / Math.PI; }));
  assert.ok(Math.max(...ang) > 130 && Math.min(...ang) < -130, `it reaches +-135 deg round the post (a projection stops at 90): ${Math.min(...ang).toFixed(0)}..${Math.max(...ang).toFixed(0)}`);
  assert.ok(Math.max(...ang) < 137 && Math.min(...ang) > -137, 'and ends there: three quarters of the way round');
  // true width: on every piece the texture u changes by (distance along the surface) / length
  for (const t of T) for (let k = 0; k < 3; k++) {
    const a = t.P[k], b = t.P[(k + 1) % 3], dl = Math.hypot(a[0] - b[0], a[2] - b[2]), du = Math.abs(t.uv[k][0] - t.uv[(k + 1) % 3][0]) * per * 0.75;
    assert.ok(Math.abs(dl - du) < 0.0012, `no stretch along the wrap: ${dl.toFixed(4)} m of surface for ${du.toFixed(4)} m of stripe`);
  }
  // the same stripe projected straight covers only the faces turned to the reader
  const pr = built([post, { ...dec, wrap: undefined }]).parts[1].wrap;
  assert.ok(pr.covered < 0.5, `projected: ${pr.covered} of the stripe lands (the post is ${(2 * R).toFixed(2)} m wide)`);
  // a full band: longer than the way round, it closes at the back without a gap
  const band = built([post, { ...dec, size: [per * 1.2, 0.04] }]);
  const ab = decalTris(band).flatMap((t) => t.P.map((p) => { const q = shift(band, p); return Math.round((Math.atan2(q[2], q[0]) * 180) / Math.PI); }));
  for (let a = -180; a < 180; a += 45) assert.ok(ab.some((x) => Math.abs(x - a) <= 1 || Math.abs(x - a - 360) <= 1), `band reaches ${a} deg`);
});

test('L11: wrap "right" bends round the other axis of the decal (a hoop over the top of a lying bar)', () => {
  const bar = { id: 'bar', type: 'box', w: 0.08, h: 0.06, d: 0.4, at: [0, 0, 0], bevel: 0.01, color: '#8a9098' };
  const r = built([bar, { type: 'wrap_decal', at: [0.04, 0.03, 0], read_from: [1, 0, 0], size: [0.05, 0.2], wrap: 'right', ...STRIPE }]);
  const T = decalTris(r), P = T.flatMap((t) => t.P.map((p) => shift(r, p)));
  assert.ok(P.some((p) => p[1] > 0.0599 && Math.abs(p[0]) < 0.02), 'over the top face');
  assert.ok(P.some((p) => p[1] < 0.0001 && Math.abs(p[0]) < 0.02), 'and under the bottom face');
  assert.ok(P.every((p) => Math.abs(p[2]) <= 0.0252), 'its 0.05 m width stays along the bar');
  assert.ok(P.every((p) => p[0] > -0.0399 || Math.abs(p[1] - 0.03) > 0.02), '0.2 m of hoop does not reach round the back face');
});

test('L11: one decal spans two parts of different height, a recess floor, and a joined body', () => {
  const a = { id: 'low', type: 'box', w: 0.1, h: 0.04, d: 0.08, at: [-0.05, 0, 0], color: '#8a9098' }, b = { id: 'high', type: 'box', w: 0.1, h: 0.06, d: 0.08, at: [0.05, 0, 0], color: '#6a7078' };
  const dec = { type: 'wrap_decal', at: [0, 0.06, 0], read_from: [0, 1, 0], up: [0, 0, -1], size: [0.16, 0.03], reach: 0.03, ...STRIPE };
  const r = built([a, b, dec]);
  const T = decalTris(r), ys = new Set(T.flatMap((t) => t.P.map((p) => Math.round(shift(r, p)[1] * 1e4))));
  assert.equal(r.parts[2].wrap.hosts, 2, 'both parts carry it');
  assert.ok(ys.has(402) && ys.has(602), `on the top of each part (0.15 mm off): ${[...ys]}`);
  assert.ok(Math.abs(r.parts[2].wrap.covered - 1) < 0.01, `whole decal landed: ${r.parts[2].wrap.covered}`);
  assert.equal(new Set(T.map((t) => t.tex.key)).size, 1, 'one texture, one material for the whole decal');
  // on: only the named part
  const one = built([a, b, { ...dec, on: ['high'] }]);
  assert.equal(one.parts[2].wrap.hosts, 1);
  assert.ok(Math.abs(one.parts[2].wrap.covered - 0.5) < 0.01);
  assert.throws(() => built([a, b, { ...dec, on: ['nope'] }]), /on "nope" is not a part id, name or tag \(parts: low, high\)/);
  // a recess cut into the part: the decal lands on its floor too (reach), and the cut walls stay bare
  const cut = { type: 'box', w: 0.03, h: 0.02, d: 0.2, at: [0.05, 0.05, 0], boolean: 'subtract', target: 'high' };
  const rc = built([a, b, cut, dec]);
  const yc = new Set(decalTris(rc).flatMap((t) => t.P.map((p) => Math.round(shift(rc, p)[1] * 1e4))));
  assert.ok(yc.has(502), `the recess floor (0.01 m down) is covered: ${[...yc]}`);
  // a joined body (bar + leg): the decal crosses the join; naming a member names the body
  const body = built([{ id: 'bar', type: 'box', w: 0.2, h: 0.04, d: 0.04, at: [0, 0.08, 0], color: '#8a9098' }, { id: 'leg', type: 'box', w: 0.04, h: 0.09, d: 0.04, at: [0, 0, 0], color: '#8a9098' }, { type: 'body', id: 'frame', of: ['bar', 'leg'], chamfer: 0.004 },
    { type: 'wrap_decal', on: ['leg'], at: [0, 0.07, 0.02], read_from: [0, 0, 1], size: [0.03, 0.1], ...STRIPE }]);
  const tb = decalTris(body), yb = tb.flatMap((t) => t.P.map((p) => shift(body, p)[1]));
  assert.ok(Math.min(...yb) < 0.03 && Math.max(...yb) > 0.115, `from the leg up over the bar: y ${Math.min(...yb).toFixed(3)}..${Math.max(...yb).toFixed(3)}`);
  assert.equal(body.parts[3].wrap.hosts, 1, 'the body is one host');
});

test('L11: errors say the fix; the general function works on any triangles', () => {
  const post = { id: 'post', type: 'cylinder', r: 0.05, h: 0.2, segments: 8, at: [0, 0, 0], color: '#8a9098' };
  assert.throws(() => built([post, { type: 'wrap_decal', at: [1, 0.1, 0], read_from: [0, 0, 1], size: [0.1, 0.04], wrap: 'up', ...STRIPE }]), /needs a part behind its centre/);
  assert.throws(() => built([post, { type: 'wrap_decal', at: [0.05, 0.1, 0], read_from: [1, 0, 0], size: [0.1, 0.04], wrap: 'round', ...STRIPE }]), /wrap must be "up" or "right"/);
  assert.throws(() => built([post, { type: 'wrap_decal', at: [0.05, 0.1, 0], read_from: [1, 0, 0], size: [0.1, 0], ...STRIPE }]), /size must be \[w, h\] > 0/);
  const off = built([post, { type: 'wrap_decal', at: [0, 5, 0], read_from: [1, 0, 0], size: [0.1, 0.04], ...STRIPE }]);
  assert.equal(off.parts[1].wrap.covered, 0, 'a decal that misses says so: covered 0');
  const tris = hostTriangles(built([post]).mesh);
  const w = wrapDecal(tris, { c: [0.05 * U, 0.1 * U, 0], n: [1, 0, 0], u: [0, 1, 0], r: [0, 0, -1] }, { size: [0.1 * U, 0.04 * U], wrap: 'up' });
  assert.ok(w.polys.length > 0 && w.stats.covered > 0.98);
});

test('L11: a blueprint decal path with follow lands on the built faces: across two layered paths, and round a chamfered bar', () => {
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-z1b-')) });
  const paths = [
    { id: 'bar', pts: rect(0, 0, 0.3, 0.06), depth: 0.05, bevel: 0.008 },
    { id: 'cover', pts: rect(0.1, 0.01, 0.2, 0.05), depth: [0.025, 0.035], bevel: 0.004, layer: 1 },
    { id: 'flash', op: 'decal', pts: rect(0.06, 0.02, 0.24, 0.04), material: 'warning', follow: true, across: ['bar'] }, // its host is the path on top under its centre (the cover); across adds the bar
    { id: 'hoop', op: 'decal', pts: rect(0.26, -0.05, 0.28, 0.11), material: 'warning', pattern: 'hazard', follow: 'v' },
  ];
  e.run('model_blueprint', { name: 'w', blueprint: { units: 'm', sides: 'near', views: { side: { paths } }, materials: { warning: '#e8b923' } }, sheet: false });
  e.run('model_build_layers', { name: 'w' });
  const lw = e.run('model_linework', { name: 'w' });
  assert.ok(lw, 'linework ran');
  const def = modelDefs(e).get('w'), r = buildModel(def, { tex: texResolver(e), getModel: (n) => modelDefs(e).get(n) });
  const W = r.parts.filter((p) => p.type === 'wrap_decal');
  assert.equal(W.length, 2, 'one flash, one hoop');
  const flash = W[0].wrap, hoop = W[1].wrap;
  assert.equal(flash.hosts, 2, 'the flash lands on the bar and on the cover over it');
  assert.ok(Math.abs(flash.covered - 1) < 0.02, `flash landed whole: ${flash.covered}`);
  // the hoop: drawn 0.16 m tall on a bar 0.06 m tall: the rest runs over the top and bottom chamfers onto the +-x faces
  assert.ok(Math.abs(hoop.covered - 1) < 0.02, `hoop landed whole: ${hoop.covered}`);
  const T = decalTris(r, W[1].i), P = T.flatMap((t) => t.P.map((p) => shift(r, p)));
  assert.ok(P.some((p) => p[1] > 0.0599) && P.some((p) => p[1] < 0.0001), 'over the top and under the bottom');
  assert.ok(P.every((p) => p[2] > 0.2599 && p[2] < 0.2801), 'its drawn 0.02 m width along the bar is kept');
  // bad values say the fix
  const bad = e.run('model_blueprint', { name: 'w2', blueprint: { units: 'm', views: { side: { paths: [paths[0], { ...paths[3], follow: 'round' }] } } }, sheet: false });
  assert.match(bad.problems.join(' '), /"hoop"\): follow must be true .* "u" or "v"/);
});
