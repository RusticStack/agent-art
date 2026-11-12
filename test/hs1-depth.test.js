// HS1 hard-surface depth: sections along a layered part's length, lateral placement (x spans, side, standoff,
// front-view sections), wrap shells, open frames, staged recesses, rods and stacks, depth feedback (extents,
// generated top / front outlines, review warnings, layering), and the model-level edge bevel.
// Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normBlueprint, validate, layerParts } from '../src/model/blueprint.js';
import { sectionRings, presetSection, SECTION_SHAPES, depthData, depthReview, spanAt } from '../src/model/bpsection.js';
import { bpLoft } from '../src/model/bploftmesh.js';
import { Engine } from '../src/engine.js';
import { runTool } from '../src/mcp.js';

const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const ctx = { tex: (c) => ({ key: String(c), name: 't', width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) }) };
function closed(m) {
  const id = new Map(), key = (x, y, z) => `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`, edges = new Map();
  for (const g of m.groups.values()) {
    const vi = (i) => { const k = key(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]); if (!id.has(k)) id.set(k, id.size); return id.get(k); };
    for (let t = 0; t < g.idx.length; t += 3) {
      const a = vi(g.idx[t]), b = vi(g.idx[t + 1]), c = vi(g.idx[t + 2]);
      if (a === b || b === c || a === c) continue;
      for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, n] of edges) { const [p, q] = k.split('>'); if (n !== 1 || edges.get(`${q}>${p}`) !== 1) bad++; }
  return bad;
}
const bounds = (m) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.pos[i + k]); hi[k] = Math.max(hi[k], g.pos[i + k]); } return [lo, hi]; };
const side = (paths, extra = {}) => normBlueprint({ units: 'm', views: { side: { paths } }, ...extra });
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

test('A: every section preset lofts into a closed part inside its outline and lateral span', () => {
  for (const shape of SECTION_SHAPES) {
    const N = side([{ id: 'bar', pts: rect(0, 0, 0.3, 0.05), x: [-0.02, 0.02], sections: [{ shape }] }]);
    const part = layerParts(N, 'side').parts[0];
    assert.equal(part.type, 'bp_loft', shape);
    const m = bpLoft(part, ctx);
    assert.equal(closed(m), 0, `${shape}: open edges`);
    const [lo, hi] = bounds(m);
    assert.ok(near(lo[2], 0) && near(hi[2], 0.3), `${shape} length`);
    assert.ok(lo[1] >= -1e-9 && hi[1] <= 0.05 + 1e-9, `${shape} height inside the outline`);
    assert.ok(lo[0] >= -0.02 - 1e-9 && hi[0] <= 0.02 + 1e-9 && hi[0] - lo[0] > 0.015, `${shape} lateral span`);
  }
  assert.equal(presetSection({ shape: 'channel', t: 0.004 }, 0.02, 0.01).length, 8);
});

test('A: a box that becomes a wedge, a top slope that changes along the length, a U-channel from an open section', () => {
  // box at the back, wedge at the front: the top width shrinks along u
  const N = side([{ id: 'nose', pts: rect(0, 0, 0.4, 0.06), x: [-0.03, 0.03], sections: [{ at: 0, shape: 'rect' }, { at: 1, shape: 'wedge', top: 0.01 }] }]);
  const { rings } = sectionRings(N.views.side[0]);
  const topW = (r) => { const ys = r.loop.map((q) => q[1]), top = Math.max(...ys), xs = r.loop.filter((q) => near(q[1], top)).map((q) => q[0]); return Math.max(...xs) - Math.min(...xs); };
  assert.ok(near(topW(rings[0]), 0.06) && near(topW(rings[rings.length - 1]), 0.01), 'box -> wedge');
  // the slope of the top changes: flat at the back, dropping to +x at the front
  const S = side([{ id: 'deck', pts: rect(0, 0, 0.3, 0.05), x: [-0.02, 0.02], sections: [{ u: 0, shape: 'slope', drop: 0 }, { u: 0.3, shape: 'slope', drop: 0.02 }] }]).views.side[0];
  const R = sectionRings(S).rings, last = R[R.length - 1].loop;
  const yAt = (L, sx) => Math.max(...L.filter((q) => Math.sign(q[0]) === sx).map((q) => q[1]));
  assert.ok(near(yAt(R[0].loop, 1), yAt(R[0].loop, -1)) && yAt(last, 1) < yAt(last, -1) - 0.015, 'top slope changes along the length');
  // an open U drawn as a polyline with a wall: 8 points, the floor at the bottom, open at the top
  const U = side([{ id: 'chan', pts: rect(0, 0, 0.2, 0.03), x: [-0.015, 0.015], sections: [{ pts: [[-0.015, 0.03], [-0.015, 0], [0.015, 0], [0.015, 0.03]], open: true, wall: 0.003 }] }]).views.side[0];
  const ur = sectionRings(U).rings[0].loop;
  assert.equal(ur.length, 8);
  const m = bpLoft(layerParts({ views: { side: [U] }, materials: null }, 'side').parts[0], ctx);
  assert.equal(closed(m), 0);
});

test('A: soft points shade smooth across the section; a notched outline trims the loft exactly; hard by default', () => {
  const N = side([{ id: 'tube', pts: rect(0, 0, 0.2, 0.04), x: [-0.02, 0.02], sections: [{ shape: 'round', n: 12 }] }]);
  const part = layerParts(N, 'side').parts[0];
  assert.equal(part.soft.length, 12);
  const m = bpLoft(part, ctx);
  assert.ok(m.faces.some(({ f }) => f.nm === 'source') && m.faces.every(({ f }) => f.nm === 'source' || f.hard), 'soft walls keep the builder normals, caps hard');
  const H = layerParts(side([{ id: 'blk', pts: rect(0, 0, 0.2, 0.04), x: [-0.02, 0.02], sections: [{ shape: 'chamfer', c: 0.006 }] }]), 'side').parts[0];
  assert.equal(H.soft, undefined);
  assert.ok(bpLoft(H, ctx).faces.every(({ f }) => f.hard));
  // an L-shaped outline (two vertical runs over part of its length) is trimmed by the outline
  const L = layerParts(side([{ id: 'ell', pts: [[0, 0], [0.2, 0], [0.2, 0.02], [0.08, 0.02], [0.08, 0.05], [0, 0.05]], x: [-0.01, 0.01], sections: [{ shape: 'rect' }] }]), 'side').parts[0];
  assert.equal(L.fit, undefined, 'an L is one vertical run everywhere: fitted, no trim');
  const C = layerParts(side([{ id: 'cee', pts: [[0, 0], [0.2, 0], [0.2, 0.015], [0.06, 0.015], [0.06, 0.035], [0.2, 0.035], [0.2, 0.05], [0, 0.05]], x: [-0.01, 0.01], sections: [{ shape: 'rect' }] }]), 'side').parts[0];
  assert.ok(C.fit, 'a C (notch) is trimmed');
  const mc = bpLoft(C, ctx);
  assert.equal(closed(mc), 0);
  assert.deepEqual(spanAt(C.fit[0].points, 0.1).slice(0, 2), [0, 0.05]);
});

test('B: x spans, x_at + x_w, side left / right / both, standoff from a host, and partial front-view sections', () => {
  const N = side([
    { id: 'core', pts: rect(0, 0, 0.3, 0.04), depth: 0.03 },
    { id: 'rail_a', pts: rect(0.05, 0.04, 0.25, 0.05), x: [0.006, 0.014] },
    { id: 'rail_b', pts: rect(0.05, 0.04, 0.25, 0.05), x_at: 0.01, x_w: 0.008, side: 'left' },
    { id: 'rail_c', pts: rect(0.05, 0.04, 0.25, 0.05), x: [0.006, 0.014], side: 'both' },
    { id: 'guard', pts: rect(0.05, 0.01, 0.25, 0.03), on: 'core', side: '+', standoff: 0.004, proud: 0.002 },
  ]);
  const P = Object.fromEntries(N.views.side.map((p) => [p.id, p]));
  assert.deepEqual(P.rail_a.depth, [0.006, 0.014]);
  assert.ok(near(P.rail_b.depth[0], -0.014) && near(P.rail_b.depth[1], -0.006));
  assert.equal(P.rail_c.mirror, true);
  assert.ok(near(P.guard.depth[0], 0.019) && near(P.guard.depth[1], 0.021), `standoff: ${P.guard.depth}`);
  assert.throws(() => side([{ id: 'a', pts: rect(0, 0, 1, 1), x: [-0.01, 0.01], side: 'left' }]), /crosses the centre/);
  assert.throws(() => normBlueprint({ units: 'm', views: { top: { paths: [{ id: 'a', pts: rect(0, 0, 1, 1), x: [0, 0.01] }] } } }), /side view/);
  // a part drawn in side + front only: the front outline is its cross-section (no top view needed)
  const F = normBlueprint({ units: 'm', views: {
    side: { paths: [{ id: 'housing', pts: rect(0, 0, 0.2, 0.05) }] },
    front: { paths: [{ id: 'housing_s', section_of: 'housing', pts: [[-0.02, 0], [0.02, 0], [0.02, 0.04], [0.01, 0.05], [-0.01, 0.05], [-0.02, 0.04]] }] },
  } });
  const h = F.views.side[0];
  assert.deepEqual(h.depth, [-0.02, 0.02]);
  assert.equal(h.sections.length, 1);
  const parts = layerParts(F, 'side').parts;
  assert.equal(parts.length, 1, 'the front path is not built on its own');
  const m = bpLoft(parts[0], ctx), [lo, hi] = bounds(m);
  assert.ok(near(lo[0], -0.02) && near(hi[0], 0.02) && near(hi[1], 0.05));
  assert.equal(closed(m), 0);
});

test('C: a wrap shell over a core with a gap and a stepped edge; open frames; staged recesses; rods and stacks', () => {
  const N = side([
    { id: 'core', pts: rect(0, 0, 0.3, 0.04), depth: 0.03, material: 'core' },
    { id: 'shell', pts: rect(0.02, 0.015, 0.28, 0.05), wrap: { over: 'core', t: 0.003, gap: 0.001, cover: ['top', 'left', 'right'] } },
  ]);
  const parts = layerParts(N, 'side').parts.filter((p) => p.tag === 'shell');
  assert.equal(parts.length, 2, 'stepped edge = two layers');
  const sh = N.views.side.find((p) => p.id === 'shell');
  assert.ok(near(sh.depth[0], -0.019, 1e-6) && near(sh.depth[1], 0.019, 1e-6), `wrap extent ${sh.depth}`);
  for (const p of parts) { const m = bpLoft(p, ctx); assert.equal(closed(m), 0); const [lo, hi] = bounds(m); assert.ok(lo[1] >= 0.015 - 1e-6 && hi[1] <= 0.045 + 1e-6, `trimmed to its outline, over the core top: ${lo[1]}..${hi[1]}`); }
  const inner = bpLoft(parts[0], ctx), [ilo] = bounds(inner);
  assert.ok(ilo[0] <= -0.016 + 1e-6 && ilo[0] >= -0.0175, 'the shell stands off the core by its gap');
  // frame: an outer rail, inner rails at their own depth round each hole, a thin web between
  const F = side([{ id: 'frm', pts: rect(0, 0, 0.2, 0.1), holes: [rect(0.05, 0.03, 0.15, 0.07)], depth: 0.03, frame: { w: 0.01, inner_w: 0.006, inner: [-0.005, 0.02], web: 0.004 } }]);
  const fp = layerParts(F, 'side').parts;
  assert.deepEqual(fp.map((p) => p.id), ['frm', 'frm_inner0', 'frm_web']);
  assert.ok(near(fp[1].t, 0.025) && near(fp[1].at[0], 0.0075) && near(fp[2].t, 0.004));
  assert.equal(fp[0].holes.length, 1);
  // staged: three stages, the last one through (a window)
  const S = side([{ id: 'plate', pts: rect(0, 0, 0.2, 0.1), depth: [0, 0.01], staged: { steps: [{ inset: 0.01, depth: 0.002 }, { inset: 0.005, depth: 0.003 }, { inset: 0.005, depth: 0.01 }] } }]);
  const cs = layerParts(S, 'side').parts.filter((p) => p.boolean === 'subtract');
  assert.equal(cs.length, 3);
  assert.ok(cs[2].t > 0.01, 'the last stage cuts through');
  assert.ok(near(cs[0].t, 0.004) && near(cs[1].t, 0.007));
  // rod with a collar; a stack of a round, a hex nut, a knurled ring and a cone
  const R = side([
    { id: 'strut', rod: { from: [0, 0], to: [0.2, 0.05], r: 0.004, collars: [{ at: 0.5, r: 0.006, len: 0.01 }] }, x_at: 0.02, x_w: 0.01 },
    { id: 'axle', stack: { from: [0, 0.1], items: [{ len: 0.02, r: 0.01 }, { len: 0.008, r: 0.012, kind: 'hex' }, { len: 0.03, r: 0.009, kind: 'knurl' }, { len: 0.01, r: 0.009, kind: 'cone', r2: 0.004 }] } },
  ]);
  const rp = layerParts(R, 'side').parts;
  const strut = rp.filter((p) => p.tag === 'strut'), axle = rp.filter((p) => p.tag === 'axle');
  assert.equal(strut.length, 2);
  assert.deepEqual(strut[0].from, [0.02, 0, 0]);
  assert.deepEqual(strut[0].to, [0.02, 0.05, 0.2]);
  assert.ok(axle.some((p) => p.sides === 6) && axle.some((p) => p.r_end !== undefined) && axle.length > 5);
  assert.ok(near(R.views.side[1].depth[1], 0.012), 'a stack spans its largest radius');
  assert.ok(validate({ units: 'm', views: { side: { paths: [{ id: 'axle', stack: { from: [0, 0], items: [{ len: 0.02, r: 0.01 }] } }] } } }).ok);
});

test('D: depth data (extents, top / front outlines, layering) and the depth review warnings', () => {
  const N = side([
    { id: 'slab', pts: rect(0, 0, 0.4, 0.1), depth: 0.06 },
    { id: 'buried', pts: rect(0.1, 0.02, 0.2, 0.06), depth: 0.02 },
    { id: 'plate_a', pts: rect(0.25, 0.02, 0.35, 0.08), depth: 0.07, material: 'shell' },
    { id: 'plate_b', pts: rect(0.3, 0.03, 0.38, 0.09), depth: 0.07, material: 'accent' },
    { id: 'plate_c', pts: rect(0.3, 0.0, 0.38, 0.02), depth: 0.07, material: 'shell' },
    { id: 'plate_d', pts: rect(0.2, 0.0, 0.3, 0.02), depth: 0.07, material: 'shell' },
    { id: 'ridge', pts: rect(0, 0.08, 0.4, 0.1), x: [-0.01, 0.01], sections: [{ shape: 'wedge' }] },
  ]);
  const W = depthReview(N);
  assert.ok(W.some((w) => /"slab": a 0.06 m constant-depth slab/.test(w)), 'wide slab');
  assert.ok(W.some((w) => /"buried" is hidden inside "slab"/.test(w)), 'hidden part');
  assert.ok(W.some((w) => /"plate_a" and "plate_b" overlap with a coplanar face/.test(w)), 'z-fight');
  assert.ok(W.some((w) => /"plate_c" and "plate_d" \(same material\)/.test(w) || /"plate_d" and "plate_c" \(same material\)/.test(w)), 'no gap');
  const D = depthData(N);
  const ridge = D.parts.find((p) => p.id === 'ridge');
  assert.equal(ridge.kind, 'loft');
  assert.deepEqual(ridge.x, [-0.01, 0.01]);
  assert.equal(D.top.length, 7);
  assert.ok(D.front.find((f) => f.id === 'ridge').pts.length >= 4);
  assert.ok(D.layering.regions > 0 && D.layering.planes_avg >= 1);
  // a plain flat build: one plane nearly everywhere
  const flat = depthData(side([{ id: 'a', pts: rect(0, 0, 1, 0.2), depth: 0.04 }])).layering;
  assert.equal(flat.flat_regions, flat.regions);
});

test('E: the blueprint edge is every path\'s default bevel (segments round it); paths override; no edge = unchanged', () => {
  const paths = [{ id: 'blk', pts: rect(0, 0, 0.2, 0.05), depth: 0.04 }, { id: 'thin', pts: rect(0, 0, 0.1, 0.02), depth: 0.001 }, { id: 'own', pts: rect(0, 0.06, 0.2, 0.08), depth: 0.02, bevel: 0 }];
  const plain = layerParts(side(paths), 'side').parts;
  assert.equal(plain[0].chamfer, undefined);
  const E1 = layerParts(side(paths, { edge: { w: 0.0015, segments: 3 } }), 'side').parts;
  assert.deepEqual(E1[0].chamfer, { w: 0.0015, h: 0.0015 });
  assert.equal(E1[0].rim_segments, 3);
  assert.ok(E1[1].chamfer.h < 0.0005, 'clamped on a thin part');
  assert.equal(E1[2].chamfer, undefined, 'bevel:0 on the path wins');
  assert.ok(validate({ units: 'm', edge: 0.0015, views: { side: { paths } } }).ok, 'an automatic edge on a thin part is not a problem');
  // lofts take the edge as chamfered corners and ends
  const L = layerParts(side([{ id: 'bar', pts: rect(0, 0, 0.2, 0.04), x: [-0.02, 0.02], sections: [{ shape: 'rect' }] }], { edge: 0.002 }), 'side').parts[0];
  assert.equal(L.rings[0].length, 1 + 16, 'rect corners chamfered: 8 points');
  const m = bpLoft(L, ctx);
  assert.equal(closed(m), 0);
  assert.throws(() => side(paths, { edge: { w: 0.001, segments: 9 } }), /segments\?:1..6/);
});

test('build_layers reports depth layering; review:"depth" returns the extent table, outlines and warnings', async () => {
  const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-hs1-')) });
  const tool = async (args) => { const c = await runTool('art_model', args, (op, a) => E.run(op, a)); return c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'); };
  const bp = { units: 'm', edge: 0.001, views: { side: { paths: [
    { id: 'core', pts: rect(0, 0, 0.3, 0.04), depth: 0.03, material: 'core' },
    { id: 'shell', pts: rect(0.02, 0.02, 0.28, 0.05), wrap: { over: 'core', t: 0.003 } },
    { id: 'rail', pts: rect(0.05, 0.05, 0.25, 0.058), x: [0.006, 0.012], side: 'both', sections: [{ shape: 'tee' }] },
  ] } } };
  const r1 = await tool({ action: 'blueprint', name: 'hs1box', blueprint: bp, sheet: false, review: 'depth' });
  assert.match(r1, /"stored":true/);
  assert.match(r1, /"layering":/);
  assert.match(r1, /"top":\[/);
  const r2 = await tool({ action: 'build_layers', name: 'hs1box' });
  assert.match(r2, /"planes_avg"/);
  assert.doesNotMatch(r2, /error/i);
  const flat = { units: 'm', views: { side: { paths: [{ id: 'a', pts: rect(0, 0, 0.5, 0.1), depth: 0.04 }] } } };
  await tool({ action: 'blueprint', name: 'hs1flat', blueprint: flat, sheet: false });
  assert.match(await tool({ action: 'build_layers', name: 'hs1flat' }), /"flat":"most of the side shows one depth plane/);
});

test('HS1 builds are deterministic', () => {
  const bp = { units: 'm', views: { side: { paths: [{ id: 'core', pts: rect(0, 0, 0.3, 0.04), depth: 0.03 }, { id: 'shell', pts: rect(0.02, 0.02, 0.28, 0.05), wrap: { over: 'core' } }, { id: 'nose', pts: rect(0.3, 0, 0.4, 0.04), x: [-0.015, 0.015], sections: [{ at: 0, shape: 'chamfer' }, { at: 1, shape: 'hex' }] }] } } };
  assert.equal(JSON.stringify(layerParts(normBlueprint(bp), 'side').parts), JSON.stringify(layerParts(normBlueprint(bp), 'side').parts));
});
