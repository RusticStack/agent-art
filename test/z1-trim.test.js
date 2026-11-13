// Z1 (L10): trimming a part by the same id drawn in a second view is done by plane clips with caps (no mesh boolean):
// the same solid as the robust boolean (volume, closed, manifold), far faster. Neutral made-up outlines only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { texResolver } from '../src/modelops.js';
import { normBlueprint, layerParts } from '../src/model/blueprint.js';
import { bpShape } from '../src/model/bpshapemesh.js';
import { manifoldStats } from '../src/csg.js';
import { convexPieces, clipToPrism } from '../src/model/prismclip.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-z1t-')) });
const ctx = { tex: texResolver(E) };
const rect = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d]];
function volume(m) {
  let v = 0;
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((q) => g.pos[g.idx[t + k] * 3 + q]));
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
const K = 32, sc = (L) => L.map(([a, b]) => [a * K, b * K]); // the builder works in internal units (32 per metre): the outlines below are metres
const part = (side, top, extra = {}) => layerParts(normBlueprint({ units: 'm', views: { side: { paths: [{ id: 'p', pts: sc(side), depth: 0.08 * K, intersect: 'top', ...extra }] }, top: { paths: [{ id: 'p', pts: sc(top.pts ?? top), ...(top.holes ? { holes: top.holes.map(sc) } : {}) }] } } }), 'side').parts[0];
const WEDGE = [[0, -0.01], [0.4, -0.03], [0.4, 0.03], [0, 0.01]];
const WAIST = [[0, -0.03], [0.15, -0.012], [0.4, -0.03], [0.4, 0.03], [0.15, 0.012], [0, 0.03]];
const NOTCH = [[0, -0.03], [0.4, -0.03], [0.4, -0.005], [0.3, -0.005], [0.3, 0.005], [0.4, 0.005], [0.4, 0.03], [0, 0.03]]; // a slot cut in from the front
const ROUND = Array.from({ length: 24 }, (_, i) => [0.2 + 0.2 * Math.cos((i / 24) * 2 * Math.PI), 0.03 * Math.sin((i / 24) * 2 * Math.PI)]);
const CAPSULE = Array.from({ length: 48 }, (_, i) => { const t = (i / 48) * 2 * Math.PI; return [0.2 + 0.2 * Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** 0.5, 0.03 + 0.03 * Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** 0.5]; });
const HOURGLASS = [...Array.from({ length: 17 }, (_, i) => [0.4 * (i / 16), -0.03 + 0.016 * Math.sin((i / 16) * Math.PI)]), ...Array.from({ length: 17 }, (_, i) => [0.4 * (1 - i / 16), 0.03 - 0.016 * Math.sin((i / 16) * Math.PI)])];
const CASES = [
  ['48-point rounded side outline with a chamfer profile, 24-gon top outline', CAPSULE, ROUND, { profile: 'chamfer' }],
  ['plain slab, wedge outline (convex)', rect(0, 0, 0.4, 0.06), WEDGE, {}],
  ['chamfered top, wedge outline', rect(0, 0, 0.4, 0.06), WEDGE, { profile: 'chamfer_top' }],
  ['plain slab, waisted outline (concave)', rect(0, 0, 0.4, 0.06), WAIST, {}],
  ['chamfer profile, waisted outline', rect(0, 0, 0.4, 0.06), WAIST, { profile: 'chamfer' }],
  ['slotted outline (concave, walls on the part\'s own faces)', rect(0, 0, 0.4, 0.06), NOTCH, {}],
  ['stepped side outline, 24-gon top outline', [[0, 0], [0.4, 0], [0.4, 0.03], [0.25, 0.03], [0.25, 0.06], [0, 0.06]], ROUND, { profile: 'chamfer_top' }],
  ['outline with a hole (a through window)', rect(0, 0, 0.4, 0.06), { pts: rect(0, -0.03, 0.4, 0.03), holes: [rect(0.1, -0.01, 0.2, 0.01)] }, {}],
  ['the outline equal to the part (every wall on a clip plane)', rect(0, 0, 0.4, 0.06), rect(0, -0.04, 0.4, 0.04), {}],
];

test('L10: the clip trim gives the same solid as the robust boolean (volume, closed, manifold) on convex, concave and holed outlines', () => {
  let tClip = 0, tBool = 0;
  const rows = [], used = [];
  for (const [name, side, top, extra] of CASES) {
    const p = part(side, top, extra);
    assert.ok(p.fit && p.fit.length === 1, `${name}: a fit`);
    bpShape(p, ctx); // warm up (textures)
    let t0 = performance.now(); const fast = bpShape(p, ctx); const a = performance.now() - t0;
    t0 = performance.now(); const slow = bpShape({ ...p, fit_method: 'boolean' }, ctx); const b = performance.now() - t0;
    if (fast.trim[0] === 'clip') { tClip += a; tBool += b; }
    const s = manifoldStats(fast), vf = volume(fast), vs = volume(slow);
    if (!name.startsWith('48-point')) assert.deepEqual(fast.trim, ['clip'], `${name}: trimmed by clips (no fall back to the boolean)`);
    used.push(fast.trim[0]);
    assert.deepEqual(slow.trim, ['boolean']);
    assert.ok(fast.triangles <= slow.triangles, `${name}: no more triangles than the boolean (${fast.triangles} against ${slow.triangles})`);
    rows.push(`${name}: clip ${a.toFixed(1)} ms (${fast.triangles} tris), boolean ${b.toFixed(1)} ms (${slow.triangles} tris)`);
    assert.equal(s.open, 0, `${name}: closed (open edges ${s.open})`);
    assert.equal(s.nonManifold, 0, `${name}: manifold`);
    assert.equal(s.flipped, 0, `${name}: consistent winding`);
    assert.ok(vf > 0 && Math.abs(vf - vs) < Math.abs(vs) * 1e-4, `${name}: volume ${vf.toExponential(6)} against the boolean's ${vs.toExponential(6)} (the outline is moved out by 0.3 micrometres)`);
    assert.ok([...fast.groups.values()].every((g) => g.faces.every((f) => f.hard)), `${name}: hard faces (faceted)`);
    assert.equal(JSON.stringify([...bpShape(p, ctx).groups.values()].map((g) => g.pos)), JSON.stringify([...fast.groups.values()].map((g) => g.pos)), `${name}: deterministic`);
  }
  console.log(`L10 timings (the cases trimmed by clips): clip ${tClip.toFixed(0)} ms, boolean ${tBool.toFixed(0)} ms (x${(tBool / tClip).toFixed(0)})\n  ${rows.join('\n  ')}`);
  console.log(`  method per case: ${used.join(', ')}`);
  assert.ok(used.filter((x) => x === 'clip').length >= 8, 'eight of the nine cases are trimmed by clips');
  assert.ok(tClip * 2 < tBool, `where the clip trim is used it is at least 2x faster: ${tClip.toFixed(0)} ms against ${tBool.toFixed(0)} ms`);
});

test('L10: a shaped trim outline (a profile across its own depth) still uses the boolean; intersect_method "boolean" is the old way', () => {
  const N = normBlueprint({ units: 'm', views: { side: { paths: [{ id: 'p', pts: rect(0, 0, 0.4, 0.06), depth: 0.08, intersect: 'top', intersect_method: 'boolean' }] }, top: { paths: [{ id: 'p', pts: WEDGE }] } } });
  const p = layerParts(N, 'side').parts[0];
  assert.equal(p.fit_method, 'boolean');
  assert.equal(manifoldStats(bpShape(p, ctx)).open, 0);
  assert.deepEqual(bpShape(p, ctx).trim, ['boolean']);
  const shaped = layerParts(normBlueprint({ units: 'm', views: { side: { paths: [{ id: 'p', pts: sc(rect(0, 0, 0.4, 0.06)), depth: 0.08 * K, intersect: 'top' }] }, top: { paths: [{ id: 'p', pts: sc(WEDGE), profile: 'chamfer' }] } } }), 'side').parts[0];
  assert.deepEqual(bpShape(shaped, ctx).trim, ['boolean'], 'a trim outline with its own profile is not a straight prism');
  // a long concave curve needs 31 convex pieces: over 12 the boolean is the faster tool (measured: 106 ms against 170 ms by clips)
  const curve = part(CAPSULE, HOURGLASS, { profile: 'chamfer' });
  const mc = bpShape(curve, ctx);
  assert.deepEqual(mc.trim, ['boolean']);
  assert.equal(manifoldStats(mc).open, 0);
  assert.throws(() => normBlueprint({ units: 'm', views: { side: { paths: [{ id: 'p', pts: rect(0, 0, 0.4, 0.06), depth: 0.08, intersect: 'top', intersect_method: 'fast' }] }, top: { paths: [{ id: 'p', pts: WEDGE }] } } }), /intersect_method must be "clip"/);
});

test('L10: convexPieces covers the outline with convex pieces; clipToPrism works on any closed mesh', () => {
  const pcs = convexPieces(WAIST.slice().reverse().reverse());
  const a2 = (L) => { let s = 0; for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  assert.ok(pcs.length >= 2 && pcs.length <= 4, `pieces: ${pcs.length}`);
  assert.ok(Math.abs(pcs.reduce((s, p) => s + a2(p.pts), 0) - Math.abs(a2(WAIST))) < 1e-9, 'the pieces cover the outline exactly');
  const box = bpShape({ type: 'bp_shape', view: 'side', points: rect(0, 0, 4, 2), depth: [-1, 1] }, ctx);
  const cut = clipToPrism(box, { ax: { u: 2, v: 0, d: 1 }, outer: [[1, -2], [3, -2], [3, 2], [1, 2]], depth: null }, ctx.tex('#808080'));
  assert.ok(Math.abs(volume(cut) - 2 * 2 * 2) < 1e-3, `a 4 x 2 x 2 box cut to the middle 2: ${volume(cut)}`);
  assert.equal(manifoldStats(cut).open, 0);
});
