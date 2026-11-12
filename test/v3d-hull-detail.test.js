// V3d: real depth on hull skins (sunk recesses, vents, framed glazing, plates with thickness / bevel / gap / steps,
// grooves), on a smooth-faceted and on an exact faceted hull; build-time caches. Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build_hull } from '../src/model/buildhull.js';
import { skinCaster, sheet2, slatOutlines } from '../src/model/skindetail.js';
import { polyDist } from '../src/model/bpread.js';

const K = 32;
const tex = (ref) => ({ key: `t:${String(ref)}`, name: String(ref), width: 1, height: 1, data: Uint8ClampedArray.from([200, 200, 200, 255]) });
const ctx = { tex, getModel: () => null };
const BODY_TOP = [[-3, -1.2], [2.5, -0.6], [3.2, 0], [2.5, 0.6], [-3, 1.2]];
const BODY_SIDE = [[-3, 0], [3.2, 0.2], [1, 0.9], [-3, 1.1]];
const BP = (extraTop = [], extraSide = []) => ({ units: 'm', views: {
  top: { paths: [{ id: 'body', pts: BODY_TOP }, ...extraTop] },
  side: { paths: [{ id: 'body', pts: BODY_SIDE }, ...extraSide] },
} });
const HATCH = { id: 'hatch', op: 'cut', pts: [[-2.2, -0.4], [-1.2, -0.4], [-1.2, 0.4], [-2.2, 0.4]], depth: [0, 2], sink: 0.08, chamfer: 0.03 };
const PANEL = { id: 'panel', pts: [[-0.6, -0.3], [0.6, -0.3], [0.6, 0.3], [-0.6, 0.3]], depth: [0, 2], t: 0.04, gap: 0.04, steps: [{ inset: 0.1, rise: 0.02 }] };
const SEAM = { id: 'seam', op: 'groove', pts: [[1.2, -0.5], [1.2, 0.5]], open: true, depth: [0, 2], w: 0.04, sink: 0.03 };
const VENT = { id: 'vent', op: 'cut', pts: [[-2.4, 0.3], [-1.2, 0.3], [-1.2, 0.7], [-2.4, 0.7]], depth: [0, 2], sink: 0.07, slats: { n: 4, dir: 'v' } };
const GLASS = { id: 'canopy', op: 'cut', pts: [[1.4, -0.25], [2.2, -0.2], [2.2, 0.2], [1.4, 0.25]], depth: [0, 2], glaze: { frame: 0.05 } };
const part = (mode, layers = { step: 0.15 }, top = [HATCH, PANEL, SEAM, GLASS], side = [VENT]) => ({ blueprint: BP(top, side), path: 'body', mode, facet: 0.7 * K, voxel: 0.08 * K, layers });
// height of the first surface a ray meets coming down (top view) / in from +x (side view), metres
const probe = (mesh, view, u, v) => { const h = skinCaster(mesh, view, K)([0, 2], -1)([u, v]); return h ? h.q[view === 'top' ? 1 : 0] / K : null; };

for (const mode of ['facets', 'faceted']) {
  test(`hull detail (${mode}): recess sinks, plate stands with steps, groove cuts a channel, far skin unchanged`, () => {
    const plain = build_hull(part(mode, null), ctx);
    const m = build_hull(part(mode), ctx);
    assert.match(m.notes.join(' '), /layers: 5 of 5 paths placed/);
    const skin = (u, v) => probe(plain, 'top', u, v);
    // recess: the floor is sink below the skin (chamfer only at the rim)
    const dh = skin(-1.7, 0) - probe(m, 'top', -1.7, 0);
    assert.ok(Math.abs(dh - 0.08) < 0.02, `recess depth ${dh}`);
    // plate: t + one step above the skin in its middle; shrunk by gap/2: its very edge is bare skin
    const up = probe(m, 'top', 0, 0) - skin(0, 0);
    assert.ok(Math.abs(up - 0.06) < 0.015, `plate + step height ${up}`);
    assert.ok(Math.abs(probe(m, 'top', 0.59, 0) - skin(0.59, 0)) < 0.01, 'the gap shows the skin at the plate edge');
    // groove: a channel below the skin on its line
    const g = skin(1.2, 0) - probe(m, 'top', 1.2, 0);
    assert.ok(g > 0.015 && g < 0.04, `groove depth ${g}`);
    // vent in the side view: recess with slats (some rays meet a slat near the skin, some the floor)
    const xs = [-2.35, -2.2, -2.05, -1.9, -1.75, -1.6, -1.45, -1.3].map((z) => probe(m, 'side', z, 0.5)), sk = probe(plain, 'side', -1.8, 0.5);
    assert.ok(xs.some((x) => sk - x > 0.05) && xs.some((x) => sk - x < 0.03), `vent ${xs.map((x) => (sk - x).toFixed(3))}`);
    // far from every detail the skin is where it was
    for (const [u, v] of [[-2.6, 0.9], [2.8, 0.05], [0, -0.9]]) assert.ok(Math.abs(probe(m, 'top', u, v) - skin(u, v)) < 1e-3, `skin moved at ${u},${v}`);
    // glazing: a glass group and a frame
    assert.ok([...m.groups.keys()].some((key) => /glass|#9fd0ff|#/.test(key)), 'groups');
    // deterministic
    const again = build_hull(part(mode), ctx);
    assert.equal(again.triangles, m.triangles);
  });
}

test('hull detail: layers detail:false keeps the V3b sheets; misses say why', () => {
  const old = build_hull(part('faceted', { step: 0.15, detail: false }), ctx);
  assert.match(old.notes.join(' '), /layers: 4 of 5 paths placed.*seam: a groove needs layers detail/);
  const off = build_hull(part('faceted', { step: 0.15 }, [{ ...HATCH, pts: HATCH.pts.map(([u, v]) => [u + 20, v]) }], []), ctx);
  assert.match(off.notes.join(' '), /0 of 1 paths placed.*1 not placed: hatch: nothing of the skin under it/);
});

test('sheet2 splits shared edges at the same points; slat outlines lie inside the outline', () => {
  const s = sheet2([[0, 0], [4, 0], [4, 1], [0, 1]], [[[1, 0.3], [1, 0.7], [2, 0.7], [2, 0.3]]], 0.3);
  // every interior edge belongs to two triangles, every ring edge to one: a closed 2D sheet without T-junctions
  const E = new Map();
  for (const t of s.T) for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], k = a < b ? `${a}_${b}` : `${b}_${a}`; E.set(k, (E.get(k) || 0) + 1); }
  const ringEdges = s.rings.reduce((n, R) => n + R.length, 0);
  assert.equal([...E.values()].filter((c) => c === 1).length, ringEdges);
  assert.ok([...E.values()].every((c) => c <= 2));
  const bars = slatOutlines([[0, 0], [2, 0], [2, 1], [0, 1]], { n: 4, dir: 'v' });
  assert.equal(bars.length, 4);
  for (const B of bars) for (const [x, y] of B) assert.ok(x >= 0 && x <= 2 && y >= 0 && y <= 1);
});

test('polyDist (packed): signed distance with holes matches the definition', () => {
  const P = [[0, 0], [4, 0], [4, 3], [0, 3]], H = [[[1, 1], [2, 1], [2, 2], [1, 2]]];
  assert.ok(Math.abs(polyDist(P, 3, 1.5, H) + 1) < 1e-12);
  assert.ok(Math.abs(polyDist(P, 1.5, 1.5, H) - 0.5) < 1e-12);
  assert.ok(Math.abs(polyDist(P, 5, 1.5) - 1) < 1e-12);
  assert.ok(Math.abs(polyDist(P, 0.5, 0.5) + 0.5) < 1e-12);
});
