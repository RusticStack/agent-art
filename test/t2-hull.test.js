// T2 A: hull skin limits (H6 clipped plates / recesses, H7 transparent glazing, H9 per-path shade in layers,
// H3 / D8 skin relax and a lumpiness measure that does not rise with few triangles). Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build_hull } from '../src/model/buildhull.js';
import { skinCaster } from '../src/model/skindetail.js';

const K = 32;
const tex = (ref) => ({ key: `t:${String(ref)}`, name: String(ref), width: 1, height: 1, data: Uint8ClampedArray.from([200, 200, 200, 255]) });
const ctx = { tex, getModel: () => null };
const BODY_TOP = [[-3, -1.2], [2.5, -0.6], [3.2, 0], [2.5, 0.6], [-3, 1.2]];
const BODY_SIDE = [[-3, 0], [3.2, 0.2], [1, 0.9], [-3, 1.1]];
const POD_TOP = [[-1, 1.5], [1, 1.5], [1, 2.5], [-1, 2.5]], POD_SIDE = [[-1, 0], [1, 0], [1, 0.5], [-1, 0.5]];
const bp = (top = [], side = []) => ({ units: 'm', views: {
  top: { paths: [{ id: 'body', pts: BODY_TOP }, { id: 'pod', pts: POD_TOP }, ...top] },
  side: { paths: [{ id: 'body', pts: BODY_SIDE }, { id: 'pod', pts: POD_SIDE }, ...side] },
} });
const hull = (top, side, layers = { step: 0.12 }, path = ['body', 'pod']) => build_hull({ blueprint: bp(top, side), path, layers }, ctx);
const probe = (mesh, u, v) => { const h = skinCaster(mesh, 'top', K)([0, 3], -1)([u, v]); return h ? h.q[1] / K : null; };
const groupsOf = (m, re) => [...m.groups.values()].filter((g) => re.test(g.tex.name || g.tex.key));

test('H6: a plate that runs off the skin edge is clipped to the skin (not a flat sheet)', () => {
  const plain = hull([], [], null);
  const P = { id: 'edge_plate', pts: [[-2.4, 0.7], [-1.6, 0.7], [-1.6, 1.4], [-2.4, 1.4]], depth: [0, 2], t: 0.05, material: '#336699' };
  const m = hull([P]);
  const note = m.notes.join(' ');
  assert.match(note, /layers: 1 of 1 paths placed/);
  assert.match(note, /clipped to the skin: edge_plate \(1 piece/);
  const up = probe(m, -2, 0.85) - probe(plain, -2, 0.85);
  assert.ok(Math.abs(up - 0.05) < 0.015, `plate stands t above the skin: ${up}`);
  // off the skin there is still nothing (no flat sheet hanging in the air)
  assert.equal(probe(m, -2, 1.3), null);
});

test('H6: a recess and a plate over two masses become one piece on each mass', () => {
  const plain = hull([], [], null);
  const P = { id: 'bridge', pts: [[-0.4, 0.3], [0.4, 0.3], [0.4, 2.0], [-0.4, 2.0]], depth: [0, 2], t: 0.04, material: '#336699' };
  const C = { id: 'slot', op: 'cut', pts: [[-0.8, 0.4], [-0.5, 0.4], [-0.5, 2.1], [-0.8, 2.1]], depth: [0, 2], sink: 0.06 };
  const m = hull([P, C]);
  const note = m.notes.join(' ');
  assert.match(note, /bridge \(2 pieces/);
  assert.match(note, /slot \(2 pieces/);
  for (const v of [0.5, 1.8]) {
    const up = probe(m, 0, v) - probe(plain, 0, v);
    assert.ok(Math.abs(up - 0.04) < 0.015, `plate on the mass at ${v}: ${up}`);
    const dn = probe(plain, -0.65, v) - probe(m, -0.65, v);
    assert.ok(Math.abs(dn - 0.06) < 0.02, `recess on the mass at ${v}: ${dn}`);
  }
  // clip:false keeps the old fallback (flat sheets)
  const old = hull([{ ...P, clip: false }]);
  assert.doesNotMatch(old.notes.join(' '), /clipped/);
});

test('H7: glazing panes are a transparent glass material group; H9: per-path shade on layer faces', () => {
  const G = { id: 'canopy', op: 'cut', pts: [[1.4, -0.25], [2.2, -0.2], [2.2, 0.2], [1.4, 0.25]], depth: [0, 2], glaze: { frame: 0.05 } };
  const flat = { id: 'flat_plate', pts: [[-0.6, -0.3], [0.6, -0.3], [0.6, 0.3], [-0.6, 0.3]], depth: [0, 2], t: 0.04, shade: 'flat', material: '#aa3333' };
  const smooth = { id: 'smooth_plate', pts: [[-2.4, -0.3], [-1.2, -0.3], [-1.2, 0.3], [-2.4, 0.3]], depth: [0, 2], t: 0.04, shade: 'smooth', crease: 50, material: '#33aa33' };
  const m = hull([G, flat, smooth], [], { step: 0.15 }, 'body');
  const glass = [...m.groups.values()].filter((g) => g.tex.material && g.tex.material.glass);
  assert.equal(glass.length, 1, 'one glass material group');
  assert.ok(glass[0].tex.material.opacity < 1 && glass[0].tex.material.blend);
  assert.ok(glass[0].faces.length > 0);
  const F = groupsOf(m, /aa3333/).flatMap((g) => g.faces), S = groupsOf(m, /33aa33/).flatMap((g) => g.faces);
  assert.ok(F.length > 10 && F.every((f) => f.nm === 'flat' && f.hard));
  assert.ok(S.length > 10 && S.every((f) => f.nm === 'smooth' && !f.hard && f.crease === 50));
});

test('D8: lumpiness does not rise just because triangles are few; H3: relax lowers it on a blended skin', async () => {
  const { skinLumpiness } = await import('../src/model/skinrelax.js');
  const { sculpt } = await import('../src/model/sculpt.js');
  const ico = (L, jit = 0) => {
    const t = (1 + Math.sqrt(5)) / 2;
    const V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((v) => v.map((x) => x / Math.hypot(...v)));
    let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let l = 0; l < L; l++) {
      const mid = new Map(), M = (a, b) => { const key = a < b ? `${a}_${b}` : `${b}_${a}`; if (!mid.has(key)) { const p = V[a].map((x, i) => (x + V[b][i]) / 2); V.push(p.map((x) => x / Math.hypot(...p))); mid.set(key, V.length - 1); } return mid.get(key); };
      F = F.flatMap(([a, b, c]) => { const ab = M(a, b), bc = M(b, c), ca = M(c, a); return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]; });
    }
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    return { P: V.flatMap((v) => { const r = 10 * (1 + jit * (rnd() - 0.5)); return v.map((x) => x * r); }), F };
  };
  const grad = (p) => { const l = Math.hypot(...p); return l > 0 ? p.map((x) => x / l) : null; };
  const coarse = ico(1), fine = ico(4), lumpy = ico(4, 0.04);
  const bend = ({ P, F }) => { // the older measure (mean bend between neighbouring triangles)
    const n = F.map((t) => { const [A, B, C] = t.map((i) => P.slice(i * 3, i * 3 + 3)); const u = B.map((x, q) => x - A[q]), w = C.map((x, q) => x - A[q]); const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...c); return c.map((x) => x / l); });
    const E = new Map(); F.forEach((t, i) => { for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], key = a < b ? `${a}_${b}` : `${b}_${a}`; (E.get(key) || E.set(key, []).get(key)).push(i); } });
    let s = 0, c = 0; for (const L of E.values()) if (L.length === 2) { s += Math.acos(Math.min(1, n[L[0]].reduce((x, v, q) => x + v * n[L[1]][q], 0))) * 57.3; c++; } return s / c;
  };
  // the older bend measure calls the clean 80-triangle sphere lumpier than a really lumpy 5120-triangle one
  assert.ok(bend(coarse) > bend(lumpy), `bend coarse ${bend(coarse)} lumpy ${bend(lumpy)}`);
  const lc = skinLumpiness(coarse.P, coarse.F, grad), lf = skinLumpiness(fine.P, fine.F, grad), ll = skinLumpiness(lumpy.P, lumpy.F, grad);
  assert.ok(lc < 1.6 && lf < 0.5, `clean spheres ${lc} ${lf}`);
  assert.ok(ll > 4 * lc, `the lumpy sphere ${ll} reads well above the clean coarse one ${lc}`);
  // sculpt reports it; relax:3 lowers it on a blended skin without changing the triangle count
  const shapes = [{ kind: 'ellipsoid', r: [40, 30, 30] }, { kind: 'ellipsoid', r: [25, 25, 25], at: [45, 10, 0], blend: 12 }, { kind: 'capsule', from: [-40, 0, 0], to: [-40, 0, 50], r: 12, blend: 10 }];
  const a = sculpt({ shapes, voxel: 3 }, ctx), b = sculpt({ shapes, voxel: 3, relax: 3 }, ctx);
  assert.match(a.notes.join(' '), /lumpiness [\d.]+ deg/);
  assert.equal(a.triangles, b.triangles);
  assert.ok(b.lumpiness < a.lumpiness * 0.92, `relax ${a.lumpiness} -> ${b.lumpiness}`);
  assert.throws(() => sculpt({ shapes, voxel: 3, relax: 99 }, ctx), /relax must be 0\.\.20/);
});
