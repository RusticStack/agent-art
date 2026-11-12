// K1: the last open tool limits, each proved on neutral made-up shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILDERS } from '../src/model/registry.js';
import { collapseOffset, offsetFolds } from '../src/model/offsetloop.js';

const ctx = { tex: (c) => ({ key: String(c), name: 't', width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) }) };
/** Welded edge counts: open (used once) and non-manifold (used 3+ times). */
export function edgeStats(m) {
  const id = new Map(), r = (x) => Math.round(x * 1e5), key = (x, y, z) => `${r(x)},${r(y)},${r(z)}`;
  const edges = new Map();
  for (const g of m.groups.values()) {
    if (!g.idx) continue;
    const vi = (i) => { const k = key(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]); if (!id.has(k)) id.set(k, id.size); return id.get(k); };
    for (let t = 0; t < g.idx.length; t += 3) {
      const a = vi(g.idx[t]), b = vi(g.idx[t + 1]), c = vi(g.idx[t + 2]);
      if (a === b || b === c || a === c) continue;
      for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = p < q ? `${p}|${q}` : `${q}|${p}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
    }
  }
  let open = 0, nm = 0;
  for (const n of edges.values()) { if (n === 1) open++; else if (n > 2) nm++; }
  return { open, nm, edges: edges.size };
}

const rect = (w, h) => [[-w, -h], [w, -h], [w, h], [-w, h]];
const oct = (w, h, c) => [[-w + c, -h], [w - c, -h], [w, -h + c], [w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + c]];
const circle = (r, n) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), 0.7 * r * Math.sin((2 * Math.PI * i) / n)]);
const ell = (s) => [[-s, -s], [s, -s], [s, 0], [0, 0], [0, s], [-s, s]];
const OUTLINES = { rect4: rect(16, 10), oct8: oct(16, 10, 4), oval16: circle(14, 16), oval32: circle(14, 32), ell6: ell(14), oct8cw: oct(16, 10, 4).reverse() };

test('K1 A: plates with layers and a chamfer stay closed over a grid of layers x chamfer x outlines', () => {
  let n = 0;
  for (const [name, points] of Object.entries(OUTLINES)) for (const nl of [0, 1, 2, 3]) for (const ch of [0, 1, 2.5, 4, 6]) for (const grow of ['out', 'center']) for (const rs of [1, 3]) {
    const layers = nl ? Array.from({ length: nl }, () => ({ inset: 1.5, rise: 0.8 })) : undefined;
    const label = `${name} layers ${nl} chamfer ${ch} ${grow} rim ${rs}`;
    const m = BUILDERS.plate({ points, t: 3, chamfer: ch, layers, grow, rim_segments: rs }, ctx);
    const s = edgeStats(m);
    assert.equal(s.open, 0, `${label}: ${s.open} open edges`);
    assert.equal(s.nm, 0, `${label}: ${s.nm} non-manifold edges`);
    n++;
  }
  // with a hole (the hole keeps a stepped frame)
  for (const nl of [1, 2]) for (const ch of [1, 4]) {
    const m = BUILDERS.plate({ points: oct(16, 10, 4), holes: [oct(5, 4, 1.5)], t: 3, chamfer: ch, layers: Array.from({ length: nl }, () => ({ inset: 1, rise: 0.8 })) }, ctx);
    const s = edgeStats(m);
    assert.equal(s.open, 0, `hole layers ${nl} chamfer ${ch}: ${s.open} open edges`);
  }
  assert.ok(n >= 400);
});

test('K1 A: the safe offset leaves the plain miter offset untouched and merges edges that would turn over', () => {
  const P = oct(16, 10, 4);
  const plain = P.map(() => [0, 0]);
  // a small offset that folds nothing comes back as the very same array
  const small = collapseOffset(P, 0.5, plain);
  assert.equal(small, plain);
  // a large one on the chamfered rectangle: the four short corner edges collapse to points, no edge reverses
  const off = collapseOffset(P, 8);
  const Q = P.map((p, i) => [p[0] + off[i][0], p[1] + off[i][1]]);
  assert.equal(offsetFolds(P, off), true, 'some edges reach zero length (merged points)');
  for (let i = 0; i < Q.length; i++) {
    const j = (i + 1) % Q.length, e = [P[j][0] - P[i][0], P[j][1] - P[i][1]], f = [Q[j][0] - Q[i][0], Q[j][1] - Q[i][1]];
    assert.ok(e[0] * f[0] + e[1] * f[1] >= -1e-9, `edge ${i} does not reverse`);
  }
  const distinct = new Set(Q.map((q) => q.map((x) => x.toFixed(6)).join(','))).size;
  assert.ok(distinct <= 6, `corner points merged (${distinct} distinct)`);
});

// ---------- B: cockpit kit pieces ----------
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { kitParts } from '../src/arch/kit.js';
import { archMats } from '../src/arch/building.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'agent-art-k1-')) });
const bctx = () => ({ tex: texResolver(E), getModel: (n) => modelDefs(E).get(n) });
const build = (parts) => buildModel({ name: 't', style: 'smooth', class: 'structure', parts, unwrap: false }, bctx());

test('K1 B: cockpit kit pieces in every style build closed, bevelled, mixed flat / smooth, sized by their options', () => {
  const mats = archMats({});
  const cases = [
    { kind: 'seat' }, { kind: 'seat', style: 'simple' }, { kind: 'seat', headrest: false, bolsters: false, arms: false },
    { kind: 'stick' }, { kind: 'stick', style: 'side' }, { kind: 'throttle' }, { kind: 'throttle', levers: 2, set: 0 },
    { kind: 'pedals' }, { kind: 'pedals', style: 'bar', angle: 20 }, { kind: 'console' }, { kind: 'console', buttons: { style: 'round' }, lip: false, cheeks: false },
    { kind: 'screen', text: ['NAV'] }, { kind: 'screen', bezel: 0.04 }, { kind: 'buttons' }, { kind: 'buttons', style: 'round' },
    { kind: 'switches' }, { kind: 'switches', style: 'rocker' }, { kind: 'holo' },
  ];
  const modes = new Set();
  for (const item of cases) {
    const label = JSON.stringify(item);
    const parts = kitParts([{ at: [0, 0], ...item }], { mats }).parts;
    assert.ok(parts.some((p) => p.chamfer !== undefined || p.bevel !== undefined), `${label}: bevelled edges`);
    for (const p of parts) if (p.normals) modes.add(p.normals);
    // every solid part on its own is closed and consistently wound (cards and decals are sheets on purpose)
    for (const p of parts.filter((q) => !['holo', 'fog_card', 'bp_decal'].includes(q.type))) {
      const s = manifoldStats(build([p]).mesh);
      assert.deepEqual([s.open, s.flipped], [0, 0], `${label} part ${p.id} (${p.type}) closed: ${JSON.stringify(s)}`);
    }
  }
  assert.ok(modes.has('flat') && modes.has('smooth'), 'flat facets and smooth round parts');
  const size = (item) => { const bb = build(kitParts([{ at: [0, 0], ...item }], { mats }).parts.filter((p) => !['holo', 'fog_card', 'bp_decal'].includes(p.type))).mesh.bounds(); return [0, 1, 2].map((i) => (bb.max[i] - bb.min[i]) / K); };
  const seat = size({ kind: 'seat', w: 0.6, arms: false }), seatTall = size({ kind: 'seat', w: 0.6, arms: false, back_h: 1.0 });
  assert.ok(Math.abs(seat[0] - 0.6) < 0.02, `seat width ${seat[0]}`);
  assert.ok(seatTall[1] - seat[1] > 0.15, `back_h raises the seat (${seat[1]} -> ${seatTall[1]})`);
  assert.ok(seat[1] > 1.1 && seat[1] < 1.6, `pilot seat about 1.1-1.6 m tall (${seat[1]})`);
  const stick = size({ kind: 'stick', h: 0.7 });
  assert.ok(Math.abs(stick[1] - 0.7) < 0.06, `stick height ${stick[1]}`);
  const con = size({ kind: 'console', w: 1.6, h: 0.8, top: 1.1, lip: false });
  assert.ok(Math.abs(con[0] - 1.6) < 0.06 && Math.abs(con[1] - 1.1) < 0.05, `console ${con}`);
  const ped = size({ kind: 'pedals', spread: 0.5 });
  assert.ok(Math.abs(ped[0] - 0.7) < 0.03, `pedal base follows spread (${ped[0]})`);
  // style variants are real alternatives
  const n = (item) => kitParts([{ at: [0, 0], ...item }], { mats }).parts.length;
  assert.ok(n({ kind: 'seat' }) > n({ kind: 'seat', style: 'simple' }), 'pilot seat has bolsters and a headrest');
  assert.ok(n({ kind: 'throttle', levers: 2 }) > n({ kind: 'throttle' }), 'two levers');
  assert.ok(kitParts([{ kind: 'pedals', at: [0, 0], style: 'bar' }], { mats }).parts.some((p) => p.type === 'tube'), 'rudder bar');
  assert.ok(kitParts([{ kind: 'buttons', at: [0, 0], style: 'round' }], { mats }).parts.some((p) => p.type === 'cylinder'), 'round caps');
});
