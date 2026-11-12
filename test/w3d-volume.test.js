// W3d volume tools: shaped cross-sections (profile presets, per-edge sizes, one-sided faces, taper, intersect
// with another view) and depth placement on a host's actual face (on / side / proud / sunk, stamps on a host,
// through_to windows and pockets). Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normBlueprint, validate, layerParts } from '../src/model/blueprint.js';
import { profileStations, normProfile, offsetEdges, faceDepthAt, PROFILES } from '../src/model/bpshape.js';
import { bpShape } from '../src/model/bpshapemesh.js';

const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const ctx = { tex: (c) => ({ key: String(c), name: 't', width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) }) };
/** Every edge of the welded triangle soup used exactly twice, in opposite directions: a closed, consistently wound mesh. */
function closed(m) {
  const id = new Map(), key = (x, y, z) => `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`;
  const edges = new Map();
  let tris = 0;
  for (const g of m.groups.values()) {
    const vi = (i) => { const k = key(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]); if (!id.has(k)) id.set(k, id.size); return id.get(k); };
    for (let t = 0; t < g.idx.length; t += 3) {
      const a = vi(g.idx[t]), b = vi(g.idx[t + 1]), c = vi(g.idx[t + 2]);
      if (a === b || b === c || a === c) continue;
      tris++;
      for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, n] of edges) { const [p, q] = k.split('>'); if (n !== 1 || edges.get(`${q}>${p}`) !== 1) bad++; }
  return { ok: bad === 0, bad, tris };
}
const bounds = (m) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.pos[i + k]); hi[k] = Math.max(hi[k], g.pos[i + k]); } return [lo, hi]; };
const one = (paths, extra = {}) => normBlueprint({ units: 'm', views: { side: { paths } }, ...extra });

test('every profile preset builds a closed faceted volume with flat normals', () => {
  for (const shape of PROFILES) {
    const N = one([{ id: 'bar', pts: rect(0, 0, 0.3, 0.06), holes: [rect(0.1, 0.02, 0.15, 0.04)], depth: 0.04, profile: shape, bevel: 0.002 }]);
    const part = layerParts(N, 'side').parts[0];
    assert.equal(part.type, 'bp_shape', shape);
    assert.ok(part.stations.length >= 3, `${shape}: ${part.stations.length} stations`);
    const m = bpShape(part, ctx), c = closed(m);
    assert.ok(c.ok, `${shape}: ${c.bad} open edges`);
    const [lo, hi] = bounds(m);
    assert.ok(Math.abs(lo[0] + 0.02) < 1e-9 && Math.abs(hi[0] - 0.02) < 1e-9, `${shape} depth extent`);
    assert.ok(hi[1] <= 0.06 + 1e-9 && lo[1] >= -1e-9, `${shape} stays inside the outline`);
  }
});

test('profile stations: per-edge sizes, a one-sided face, explicit stations, and the plain slab', () => {
  const prof = normProfile({ shape: 'chamfer', top: 0.01, bottom: 0.002, d0: false }, 'p', 0.04, 0.03);
  const S = profileStations(prof, [-0.02, 0.02]);
  const face = S[S.length - 1];
  assert.deepEqual(face.slice(0, 3), [0.02, 0.01, 0.002]); // the d1 face: big top chamfer, small bottom
  assert.deepEqual(S[0], [-0.02, 0, 0, 0, 0]); // d0 = false: a flat face
  assert.ok(S.some((r) => Math.abs(r[0] - 0.01) < 1e-9 && r[2] === 0 && r[1] === 0)); // the top chamfer ends 0.01 m in
  const E = profileStations(normProfile([[0, 0], [0.5, { top: 0.004 }], [1, 0.002]], 'p', 0.04, 0.03), [0, 0.04]);
  assert.deepEqual(E.map((r) => r[0]), [0, 0.02, 0.04]);
  assert.deepEqual(E[1].slice(1), [0.004, 0, 0, 0]);
  assert.deepEqual(profileStations(null, [0, 1]), [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0]]);
  // an edge facing up moves down by top; a 45-degree edge takes half of each direction's inset
  const L = offsetEdges(rect(0, 0, 1, 1), [0.1, 0, 0, 0]);
  assert.deepEqual(L.map((p) => p.map((x) => +x.toFixed(9))), [[0, 0], [1, 0], [1, 0.9], [0, 0.9]]);
  assert.throws(() => one([{ id: 'x', pts: rect(0, 0, 1, 1), depth: 0.1, profile: 'blob' }]), /presets: chamfer/);
  assert.throws(() => one([{ id: 'x', pts: rect(0, 0, 1, 1), depth: 0.1, profile: { top: -1 } }]), />= 0 metres/);
});

test('taper scales the depth from one end to the other; intersect trims by the top outline (closed result)', () => {
  const N = normBlueprint({ units: 'm', views: {
    side: { paths: [
      { id: 'tap', pts: rect(0, 0, 0.4, 0.05), depth: 0.04, taper: [1, 0.5] },
      { id: 'fit', pts: rect(0, 0.1, 0.4, 0.16), depth: 0.08, profile: 'chamfer_top', intersect: 'top' },
    ] },
    top: { paths: [{ id: 'fit', pts: [[0, -0.01], [0.4, -0.03], [0.4, 0.03], [0, 0.01]] }] },
  } });
  const r = layerParts(N, 'side');
  assert.equal(r.parts.length, 2);
  assert.equal(layerParts(N, 'top').counts.trims, 1); // the top outline is not built on its own
  const tap = bpShape(r.parts[0], ctx);
  assert.ok(closed(tap).ok);
  let atFront = [Infinity, -Infinity];
  for (const g of tap.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (Math.abs(g.pos[i + 2] - 0.4) < 1e-9) atFront = [Math.min(atFront[0], g.pos[i]), Math.max(atFront[1], g.pos[i])];
  assert.ok(Math.abs(atFront[1] - 0.01) < 1e-9 && Math.abs(atFront[0] + 0.01) < 1e-9, `front depth ${atFront}`);
  const fit = bpShape(r.parts[1], ctx), c = closed(fit);
  assert.ok(c.ok, `${c.bad} open edges after the intersect`);
  const [lo, hi] = bounds(fit);
  assert.ok(hi[0] <= 0.03 + 1e-6 && lo[0] >= -0.03 - 1e-6 && hi[0] > 0.029, `x extent ${lo[0]}..${hi[0]}`);
  assert.throws(() => one([{ id: 'q', pts: rect(0, 0, 1, 1), depth: 0.1, intersect: 'top' }]), /needs a path with the same id "q"/);
});

test('on / side / proud / sunk: a part sits on its host face, also on a chamfered or round host', () => {
  const N = one([
    { id: 'host', pts: rect(0, 0, 0.3, 0.06), depth: 0.04 },
    { id: 'shaped', pts: rect(0, 0.1, 0.3, 0.16), depth: 0.04, profile: { top: { w: 0.02, h: 0.01 } } },
    { id: 'tube', pts: rect(0, 0.2, 0.3, 0.24), revolve: true },
    { id: 'pad', pts: rect(0.1, 0.02, 0.12, 0.04), on: 'host', proud: 0.003 },
    { id: 'pad_r', pts: rect(0.1, 0.02, 0.12, 0.04), on: 'host', side: '+', depth: 0.002 },
    { id: 'pad_l', pts: rect(0.15, 0.02, 0.17, 0.04), on: 'host', side: 'left', sunk: 0.001 },
    { id: 'low', pts: rect(0.1, 0.105, 0.12, 0.115), on: 'shaped', side: '+' },
    { id: 'high', pts: rect(0.1, 0.152, 0.12, 0.158), on: 'shaped', side: '+' },
    { id: 'on_tube', pts: rect(0.1, 0.235, 0.12, 0.239), on: 'tube', side: '+' },
  ]);
  const P = Object.fromEntries(N.views.side.map((p) => [p.id, p]));
  assert.ok(P.pad.mirror, 'a centred host: both faces by default');
  assert.ok(Math.abs(P.pad.depth[1] - 0.023) < 1e-9 && P.pad.depth[0] < 0.02, JSON.stringify(P.pad.depth));
  assert.ok(!P.pad_r.mirror && Math.abs(P.pad_r.depth[1] - 0.022) < 1e-9);
  assert.ok(Math.abs(P.pad_l.depth[1] + 0.0195) < 1e-9 && Math.abs(P.pad_l.depth[0] + 0.022) < 1e-9, JSON.stringify(P.pad_l.depth)); // 3 mm proud minus 1 mm sunk
  assert.ok(Math.abs(P.low.depth[1] - 0.023) < 1e-9, 'under the chamfer: the full face');
  assert.ok(P.high.depth[1] < 0.023 - 0.002, `near the chamfered top edge the face is lower (${P.high.depth[1]})`);
  assert.ok(P.on_tube.depth[1] < 0.02 + 0.003 && P.on_tube.depth[1] > 0.003, `on the round tube: ${P.on_tube.depth}`);
  assert.equal(faceDepthAt(P.host, [0.5, 0.5], 1), null);
  assert.throws(() => one([{ id: 'h', pts: rect(0, 0, 0.1, 0.1), depth: 0.02 }, { id: 'p', pts: rect(0.3, 0.3, 0.4, 0.4), on: 'h' }]), /not over its host "h"/);
  assert.throws(() => one([{ id: 'p', pts: rect(0, 0, 0.1, 0.1), on: 'nope' }]), /on "nope" is not another add path/);
  assert.throws(() => one([{ id: 'p', pts: rect(0, 0, 0.1, 0.1), depth: 0.1, proud: 0.01 }]), /add on:/);
  assert.throws(() => one([{ id: 'a', pts: rect(0, 0, 0.1, 0.1), on: 'b' }, { id: 'b', pts: rect(0, 0, 0.1, 0.1), on: 'a' }]), /circle/);
});

test('stamps on a host keep their own layering and move onto the face at the anchor', () => {
  const N = one([
    { id: 'host', pts: rect(0, 0, 0.3, 0.06), depth: [-0.01, 0.03] },
    { stamp: 'bolt', at: [0.05, 0.03], on: 'host', id_prefix: 'b' },
  ]);
  const B = N.views.side.filter((p) => p.id.startsWith('b_'));
  assert.ok(B.length >= 2);
  const lo = Math.min(...B.map((p) => p.depth[0])), hi = Math.max(...B.map((p) => p.depth[1]));
  assert.ok(Math.abs(lo - 0.03) < 0.0011 && hi > 0.03 && hi < 0.04, `bolt depth ${lo}..${hi}`); // the host's +face (its depth is not centred)
  assert.ok(B.every((p) => !p.mirror));
  assert.ok(validate({ units: 'm', views: { side: { paths: [{ id: 'host', pts: rect(0, 0, 0.3, 0.06), depth: [-0.01, 0.03] }, { stamp: 'vent', at: [0.1, 0.02], on: 'host' }] } } }).ok);
});

test('through_to: a window cut reaches the inner part; a pocket stops on it', () => {
  const N = one([
    { id: 'core', pts: rect(0.05, 0.01, 0.25, 0.05), depth: 0.012 },
    { id: 'shell', pts: rect(0, 0, 0.3, 0.06), depth: 0.04, layer: 1 },
    { id: 'win', op: 'cut', pts: rect(0.1, 0.02, 0.2, 0.04), through_to: 'core', layer: 2 },
    { id: 'lid', pts: rect(0, 0.07, 0.3, 0.1), depth: 0.04, pocket: { inset: 0.005 }, through_to: 'inner' },
    { id: 'inner', pts: rect(0.05, 0.075, 0.25, 0.095), depth: 0.01 },
  ]);
  const P = Object.fromEntries(N.views.side.map((p) => [p.id, p]));
  assert.ok(P.win.mirror);
  assert.ok(Math.abs(P.win.depth[0] - 0.0065) < 1e-9 && P.win.depth[1] > 0.02, JSON.stringify(P.win.depth));
  const r = layerParts(N, 'side');
  const cutters = r.parts.filter((q) => q.boolean === 'subtract' && q.tag === 'win');
  assert.deepEqual(cutters.map((q) => q.target), ['shell'], 'the window cuts the shell, not the core');
  assert.ok(Math.abs(P.lid.pocket.depth - (0.02 - 0.005 - 0.0005)) < 1e-9, `pocket depth ${P.lid.pocket.depth}`);
});

test('shaped builds are deterministic and plain paths are unchanged', () => {
  const B = { units: 'm', views: { side: { paths: [{ id: 'a', pts: rect(0, 0, 0.3, 0.06), depth: 0.04, profile: 'wedge', taper: 0.7 }, { id: 'b', pts: rect(0, 0.1, 0.3, 0.16), depth: 0.04, bevel: 0.002 }] } } };
  const r1 = layerParts(normBlueprint(B), 'side'), r2 = layerParts(normBlueprint(B), 'side');
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
  const m1 = bpShape(r1.parts[0], ctx), m2 = bpShape(r2.parts[0], ctx);
  assert.equal(JSON.stringify([...m1.groups.values()].map((g) => g.pos)), JSON.stringify([...m2.groups.values()].map((g) => g.pos)));
  assert.equal(r1.parts[1].type, 'plate'); // no profile / taper / intersect: the slab as before
});

test('decals follow round and shaped faces (relief grid) and share one atlas texture', async () => {
  const { lineParts, decalAtlas } = await import('../src/model/blueprint.js');
  const { bpDecal } = await import('../src/model/bpdecal.js');
  const N = one([
    { id: 'tube', pts: rect(0, 0, 0.3, 0.04), revolve: true },
    { id: 'box', pts: rect(0, 0.1, 0.3, 0.16), depth: 0.04, profile: 'crowned' },
    { id: 'flat', pts: rect(0, 0.2, 0.3, 0.26), depth: 0.04 },
    { id: 'd_tube', op: 'decal', pts: rect(0.05, 0.005, 0.15, 0.035), text: 'AB 12', host: 'tube' },
    { id: 'd_box', op: 'decal', pts: rect(0.05, 0.12, 0.15, 0.158), pattern: 'hazard', material: 'warning' },
    { id: 'd_flat', op: 'decal', pts: rect(0.05, 0.21, 0.15, 0.25), text: 'OK' },
  ]);
  const r = lineParts(N, 'side');
  const tube = r.parts.filter((q) => q.tag === 'd_tube'), flat = r.parts.filter((q) => q.tag === 'd_flat');
  assert.equal(tube.length, 2, 'both faces of the centred tube');
  assert.ok(tube[0].relief && tube[0].relief.h.length === (tube[0].relief.n[0] + 1) * (tube[0].relief.n[1] + 1));
  assert.ok(Math.min(...tube[0].relief.h) < -0.002, 'the grid bends back with the tube');
  assert.ok(Math.abs(tube[0].at[0] - (0.02 + 0.00015)) < 0.0006, `centre on the tube's crest: ${tube[0].at}`);
  assert.ok(r.parts.find((q) => q.tag === 'd_box').relief, 'a crowned host bends the decal too');
  assert.ok(flat.every((q) => !q.relief), 'flat hosts keep the single quad');
  const m = bpDecal(tube[0]);
  const g = [...m.groups.values()][0];
  assert.equal(g.idx.length / 3, tube[0].relief.n[0] * tube[0].relief.n[1] * 2);
  // atlas: one texture for every decal (plain kind), quads point at distinct cells
  const A = lineParts(N, 'side', { atlas: true }).parts.filter((q) => q.type === 'bp_decal');
  assert.equal(A.length, 1);
  assert.equal(A[0].quads.length, 6);
  const uvs = A[0].quads.map((q) => q.uv.join(','));
  assert.equal(new Set(uvs).size, 6, 'one cell per decal face');
  const am = bpDecal(A[0]);
  assert.equal(am.groups.size, 1, 'one texture, one material');
  const t = [...am.groups.values()][0].tex;
  assert.ok(t.width <= 4096 && t.height <= 4096 && t.data.some((x, i) => i % 4 === 3 && x > 0));
  assert.deepEqual(decalAtlas([]), []);
});

test('from_image: a dark object on a dark vignetted backdrop (box / seed), and a report when the trace is unreliable', async () => {
  const { traceImage } = await import('../src/model/blueprint.js');
  const W = 200, H = 120, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const r = Math.hypot((x - W / 2) / W, (y - H / 2) / H), v = Math.round(62 - 70 * r * r); // vignette: 62 in the middle, darker out
    const obj = x >= 50 && x < 150 && y >= 40 && y < 80 && !(x >= 90 && x < 110 && y >= 52 && y < 68); // a frame with a window
    const c = obj ? 28 : v;
    data.set([c, c + 2, c + 4, 255], (y * W + x) * 4);
  }
  const img = { width: W, height: H, data };
  const old = traceImage(img, { width_m: 2, tolerance: 20 }); // the corner colour as the backdrop: the vignette merges in
  const ou = old.flatMap((p) => p.pts.map((q) => q[0]));
  assert.ok(!old.length || Math.min(...ou) < 0.4 || Math.max(...ou) > 1.6, 'the plain trace does not find the object alone');
  const t = traceImage(img, { width_m: 2, box: [30, 20, 170, 100], seed: [60, 45], tolerance: 18 });
  assert.equal(t.length, 1, `one outline (got ${t.length})`);
  const us = t[0].pts.map((q) => q[0]), vs = t[0].pts.map((q) => q[1]);
  assert.ok(Math.abs(Math.min(...us) - 0.5) < 0.03 && Math.abs(Math.max(...us) - 1.5) < 0.03, `u ${Math.min(...us)}..${Math.max(...us)}`);
  assert.ok(Math.abs(Math.max(...vs) - Math.min(...vs) - 0.4) < 0.03, 'height 0.4 m');
  assert.equal(t[0].holes?.length, 1, 'the window stays a hole');
  assert.ok(t.report.reliable, t.report.why.join('; '));
  const tight = traceImage(img, { width_m: 2, box: [52, 42, 148, 78], tolerance: 18 }); // a box inside the object: it fills it
  assert.equal(tight.report.reliable, false);
  assert.ok(tight.report.why.some((w) => /border|blob/.test(w)));
  const { Engine } = await import('../src/engine.js');
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-w3d-')) });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-w3d-img-')), 'dark.png');
  const { encodePNG } = await import('../src/png.js');
  fs.writeFileSync(file, encodePNG(W, H, data));
  const r = E.run('model_blueprint', { name: 'trace_bad', from_image: { path: file, width_m: 2, box: [52, 42, 148, 78], tolerance: 18 }, sheet: false });
  assert.equal(r.stored, false);
  assert.match(r.next, /perspective photo/);
  const ok = E.run('model_blueprint', { name: 'trace_ok', from_image: { path: file, width_m: 2, box: [30, 20, 170, 100], seed: [60, 45], tolerance: 18 }, sheet: false });
  assert.ok(ok.stored && ok.traced.reliable, JSON.stringify(ok.traced));
});

test('form wear: bevel strips read as edges, pocket floors as cavities; library materials as roles', async () => {
  const { classifyFaces, formWear } = await import('../src/model/wearform.js');
  const { materialFields } = await import('../src/model/blueprint.js');
  const { MATERIAL_LIBRARY, libPart } = await import('../src/model/matlib.js');
  const { robustBoolean } = await import('../src/meshbool.js');
  const N = one([{ id: 'bar', pts: rect(0, 0, 0.3, 0.06), depth: 0.04, profile: { shape: 'chamfer', size: 0.004 } }]);
  const m = bpShape(layerParts(N, 'side').parts[0], ctx);
  const K = classifyFaces(m);
  const edges = K.filter((r) => r.kind === 'edge').length;
  assert.ok(edges >= 8, `chamfer strips found as edges: ${edges}`);
  assert.equal(K.filter((r) => r.kind === 'edge' && Math.abs(r.f.n[0]) > 0.99).length, 0, 'the big faces are not edges');
  const w = formWear(m, { edges: 0.5, cavity: 0.5, seed: 2 });
  assert.ok(w.groups.size >= 2);
  const tris = (x) => [...x.groups.values()].reduce((s, g) => s + g.idx.length, 0);
  assert.equal(tris(w), tris(m), 'same triangles');
  // a block with a pocket: its floor is bounded by concave creases
  const box = bpShape({ view: 'side', points: rect(0, 0, 0.1, 0.1), depth: [0, 0.02] }, ctx);
  const cut = robustBoolean('subtract', box, bpShape({ view: 'side', points: rect(0.03, 0.03, 0.07, 0.07), depth: [0.01, 0.03] }, ctx)).mesh;
  assert.ok(classifyFaces(cut).some((r) => r.kind === 'cavity' && r.f.n[0] > 0.99), 'the pocket floor is a cavity');
  for (const k of Object.keys(MATERIAL_LIBRARY)) assert.ok(materialFields(k).color, k);
  const f = materialFields('shell', { shell: { lib: 'painted_metal', color: '#6b7d5a', streaks: 0.3 } });
  assert.equal(f.color, '#6b7d5a');
  assert.deepEqual(Object.keys(f.wear).sort(), ['amount', 'cavity', 'edges', 'seed', 'streaks']);
  assert.ok(libPart('glass').glass && libPart('emissive').material.emissive && libPart('rubber').material.rough > 0.8);
  assert.throws(() => materialFields('x', { x: { color: '#ffffff', edges: 2 } }), /edges must be 0..1/);
  assert.deepEqual(materialFields('shell', { shell: { color: '#808080', wear: 0.3 } }).wear, { amount: 0.3, seed: 1 }, 'W3c wear unchanged');
});
