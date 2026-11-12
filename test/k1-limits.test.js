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

// ---------- C: hull lining along the true surface normal; hull rooms compared ----------
import { liner } from '../src/arch/liner.js';
import { normHullRoom } from '../src/arch/inhull.js';

test('K1 C: a liner on a tapering tunnel keeps its thickness along the true surface normal', () => {
  const circ = (r) => Array.from({ length: 32 }, (_, i) => [r * Math.cos((2 * Math.PI * i) / 32), r * Math.sin((2 * Math.PI * i) / 32)]);
  const st = [{ z: 0, points: circ(1) }, { z: 1, points: circ(0.5) }], t = 0.1;
  const outerX = (m) => { let best = -Infinity; for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (Math.abs(g.pos[i + 2]) < 1e-9 && Math.abs(g.pos[i + 1]) < 1e-9) best = Math.max(best, g.pos[i]); return best; };
  // the cone's surface leans 0.5 m per m: a parallel surface 0.1 away sits 0.1 * sqrt(1.25) out within the section
  const x = outerX(liner({ stations: st, t }, ctx));
  assert.ok(Math.abs(x - (1 + t * Math.sqrt(1.25))) < 1e-9, `outer face at ${x}`);
  // the true distance from that outer point to the inner cone (normal (1, 0, 0.5) / |.|) is t
  assert.ok(Math.abs((x - 1) / Math.sqrt(1.25) - t) < 1e-9);
  assert.ok(Math.abs(outerX(liner({ stations: st, t, true_normal: false }, ctx)) - (1 + t)) < 1e-9, 'true_normal:false keeps the old in-plane offset');
  // a straight tunnel is unchanged (same offset as before)
  assert.ok(Math.abs(outerX(liner({ stations: [{ z: 0, points: circ(1) }, { z: 1, points: circ(1) }], t }, ctx)) - (1 + t)) < 1e-12);
  assert.equal(edgeStats(liner({ stations: st, t }, ctx)).open, 0, 'closed');
});

const STEEP = (rooms) => ({ units: 'm', views: {
  top: { paths: [{ id: 'hull', pts: [[-2.5, -1.6], [2.5, -1.0], [2.5, 1.0], [-2.5, 1.6]], depth: [0, 3] }] },
  side: { paths: [{ id: 'hull', pts: [[-2.5, 0], [2.5, 0.4], [2.5, 1.8], [-2.5, 3.2]], depth: [-1.6, 1.6] }] } }, rooms });

test('K1 C: a room inside a hull that slopes along its length keeps wall_t to the skin along the true normal', () => {
  const minDist = (Rm, P, z) => {
    let best = Infinity;
    for (let zz = z - 1; zz <= z + 1 + 1e-9; zz += 0.005) {
      const R = Rm.ring(zz).P;
      for (let i = 0; i < R.length; i++) {
        const a = R[i], b = R[(i + 1) % R.length];
        for (let k = 0; k < 16; k++) { const s = k / 16, q = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, zz]; for (const p of P) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], z - q[2])); }
      }
    }
    return best;
  };
  const room = { inside_of: 'hull', z: [-1.6, 1.6], floor: 0.6, wall_t: 0.2 };
  const bp = STEEP({ cabin: room });
  const Rm = normHullRoom('cabin', room, bp, { id: 'hull', mode: 'faceted' });
  const old = normHullRoom('cabin', { ...room, true_normal: false }, bp, { id: 'hull', mode: 'faceted' });
  const top = (P) => [P.reduce((b, p) => (p[1] > b[1] ? p : b))]; // the roof point: where the skin slopes most along z
  const dNew = minDist(Rm, top(Rm.inner(0)), 0), dOld = minDist(old, top(old.inner(0)), 0);
  assert.ok(dNew > 0.2 * 0.97 && dNew < 0.2 * 1.06, `true-normal wall ${dNew.toFixed(4)} m`);
  assert.ok(dOld < 0.2 * 0.97, `the in-plane inset was thinner (${dOld.toFixed(4)} m)`);
});

test('K1 C: compare views:["rooms"] compares a room inside a hull (plan, sides, ends) and finds a moved door', () => {
  const bp = STEEP({ cabin: { inside_of: 'hull', z: [-1.8, 1.8], floor: 0.5, openings: [{ side: 'left', z: 0, w: 0.8, h: 1.2 }, { side: 'back' }] } });
  E.run('model_blueprint', { name: 'k1craft', blueprint: bp, sheet: false });
  E.run('model_update', { name: 'k1craft', parts: [{ type: 'build_hull', id: 'hull', path: 'hull' }] });
  E.run('model_build_place', { name: 'k1craft' });
  const r = E.run('model_compare', { name: 'k1craft', views: ['rooms'] });
  const res = r.results.find((q) => q.room === 'cabin');
  assert.ok(!res.skipped, 'not skipped');
  assert.equal(res.walls, 4, 'left, right, back end, front end');
  assert.ok(r.score >= 0.95, `built as drawn: ${r.score}`);
  bp.rooms.cabin.openings[0].z = -1; // the drawing moves the door; the model is not rebuilt
  E.run('model_blueprint', { name: 'k1craft', blueprint: bp, sheet: false });
  const r2 = E.run('model_compare', { name: 'k1craft', views: ['rooms'] });
  const w = r2.results.find((q) => q.room === 'cabin').worst[0];
  assert.equal(w.view, 'room cabin left side');
  assert.ok(w.iou < 0.9 && w.regions.some((g) => /missing/.test(g.what)), JSON.stringify(w));
});

// ---------- D: cavity wear as a gradient into corners, also on faces made by cuts (L12) ----------
test('K1 D (L12): cavity wear is a gradient into the concave creases, faces made by a cut are worn too, the mesh stays closed', () => {
  const slab = (wear) => [
    { type: 'plate', id: 'slab', points: [[-0.3, -0.2], [0.3, -0.2], [0.3, 0.2], [-0.3, 0.2]], t: 0.1, wear },
    { type: 'box', w: 0.2, h: 0.1, d: 0.15, at: [0, 0.06, 0], boolean: 'subtract', target: 'slab' },
  ];
  const b = buildModel({ name: 't', style: 'smooth', class: 'prop', parts: slab({ cavity: 1, seed: 1 }), unwrap: false }, bctx());
  const ramp = [...b.mesh.groups.values()].find((g) => /cavramp/.test(g.tex.key));
  assert.ok(ramp && ramp.faces.length >= 5, 'the pocket floor and walls (made by the cut) take the cavity ramp');
  const us = []; for (let i = 0; i < ramp.uv.length; i += 2) us.push(ramp.uv[i]);
  assert.ok(Math.min(...us) < 0.05 && Math.max(...us) > 0.9, `u runs from the corner (dark) to the base colour: ${Math.min(...us).toFixed(3)}..${Math.max(...us).toFixed(3)}`);
  const s = manifoldStats(b.mesh);
  assert.deepEqual([s.open, s.flipped], [0, 0], `closed after the gradient faces: ${JSON.stringify(s)}`);
  // the floor: its middle is lighter than its edge (a vertex in the middle has a larger u)
  const floorY = Math.min(...Array.from({ length: ramp.pos.length / 3 }, (_, i) => ramp.pos[i * 3 + 1]));
  const onFloor = Array.from({ length: ramp.pos.length / 3 }, (_, i) => i).filter((i) => Math.abs(ramp.pos[i * 3 + 1] - floorY) < 1e-6);
  const centre = onFloor.reduce((bst, i) => (Math.hypot(ramp.pos[i * 3], ramp.pos[i * 3 + 2]) < Math.hypot(ramp.pos[bst * 3], ramp.pos[bst * 3 + 2]) ? i : bst));
  assert.ok(ramp.uv[centre * 2] > 0.5, `floor middle lighter (u ${ramp.uv[centre * 2]})`);
  // gradient:false keeps the old whole-face darkening
  const flat = buildModel({ name: 't', style: 'smooth', class: 'prop', parts: slab({ cavity: 1, seed: 1, gradient: false }), unwrap: false }, bctx());
  const keys = [...flat.mesh.groups.values()].map((g) => g.tex.key);
  assert.ok(keys.some((k) => /:cavity$/.test(k)) && !keys.some((k) => /cavramp/.test(k)), keys.join(' '));
});
