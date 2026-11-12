// T2 D: effects. rock_scatter (F1: rocks / asteroids / debris from the planet tool's rock shapes), fx parts bound to a
// socket by name (F2), soft-edged smoke (F3). The runtime side (socket mount, soft shell, grade re-attach after a
// context restore, F4) is tested in packages/three/test/t2-fx.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-t2fx-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models here'); } });
const built = (parts, extra = {}) => buildModel({ name: 't', style: 'smooth', class: 'prop', parts: [].concat(parts), unwrap: false, ...extra }, ctx());
const notes = (r) => r.parts.flatMap((p) => p.notes || []).join(' ');
const verts = (r) => { const out = []; for (const g of r.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i] / 32, g.pos[i + 1] / 32, g.pos[i + 2] / 32]); return out; };

test('F1: rock_scatter lays faceted rocks on the ground, a field of asteroids, a ring; deterministic; metres', () => {
  const g = built({ type: 'rock_scatter', count: 30, r: 3, size: [0.1, 0.5], seed: 2 });
  assert.match(notes(g), /scatter ground: 30 of 30/);
  const V = verts(g);
  // origin shift: the model is re-centred, so check the spread and the height instead of absolute positions
  const xs = V.map((p) => p[0]), ys = V.map((p) => p[1]), zs = V.map((p) => p[2]);
  assert.ok(Math.max(...xs) - Math.min(...xs) <= 7.2 && Math.max(...zs) - Math.min(...zs) <= 7.2, 'inside the 3 m disc (+ rock size)');
  assert.ok(Math.max(...ys) - Math.min(...ys) < 1.2, 'ground rocks stay low');
  const again = built({ type: 'rock_scatter', count: 30, r: 3, size: [0.1, 0.5], seed: 2 });
  assert.deepEqual(verts(again).slice(0, 50), V.slice(0, 50));
  assert.notDeepEqual(verts(built({ type: 'rock_scatter', count: 30, r: 3, size: [0.1, 0.5], seed: 3 })).slice(0, 50), V.slice(0, 50));
  const f = built({ type: 'rock_scatter', layout: 'field', count: 40, r: 10, size: [0.3, 2], seed: 1 });
  const fy = verts(f).map((p) => p[1]);
  assert.ok(Math.max(...fy) - Math.min(...fy) > 8, 'a volume, not a floor');
  const ring = built({ type: 'rock_scatter', layout: 'ring', count: 60, r: [8, 12], h: 1, size: [0.2, 0.8], kind: 'shard' });
  assert.match(notes(ring), /scatter ring: \d+ of 60 shard rocks/);
  assert.throws(() => built({ type: 'rock_scatter', layout: 'ring', r: 5 }), /ring needs r:\[r0, r1\]/);
  assert.throws(() => built({ type: 'rock_scatter', kind: 'cube' }), /kind must be "mix" or a rock kind/);
  // too many for the area: says how to fix
  assert.match(notes(built({ type: 'rock_scatter', count: 400, r: 0.5, size: [0.3, 0.4] })), /the area is full/);
});

test('F2: an fx part bound to a socket by name sits at the socket and its marker names the socket', () => {
  const r = built([{ type: 'box', w: 0.2, h: 0.2, d: 1 }, { type: 'fx', kind: 'flash', t: 0.03, socket: 'muzzle' }], { sockets: { muzzle: { at: [0, 0.05, 0.6], dir: [0, 0, 1] } } });
  const mk = r.markers.find((m) => m.kind === 'fx');
  assert.equal(mk.data.fx.socket, 'muzzle');
  const box = built([{ type: 'box', w: 0.2, h: 0.2, d: 1 }], { sockets: { muzzle: { at: [0, 0.05, 0.6] } } });
  void box;
  // the marker sits where the socket is (same frame as the other parts: 0.6 m forward of the box centre)
  const plain = built([{ type: 'box', w: 0.2, h: 0.2, d: 1 }, { type: 'fx', kind: 'flash', t: 0.03, at: [0, 0.05, 0.6] }]);
  assert.deepEqual(mk.pos, plain.markers.find((m) => m.kind === 'fx').pos);
  assert.throws(() => built([{ type: 'box', w: 0.2, h: 0.2, d: 1 }, { type: 'fx', kind: 'flash', socket: 'nozzle' }], { sockets: { muzzle: { at: [0, 0, 0.6] } } }), /fx socket "nozzle" is not a socket of this model \(sockets: muzzle\)/);
});

test('F3: soft smoke: faded cores and fainter larger shells (alpha materials), still faceted pieces', () => {
  const hard = built({ type: 'fx', kind: 'smoke', t: 1, seed: 3 }), soft = built({ type: 'fx', kind: 'smoke', t: 1, seed: 3, soft: 0.8 });
  assert.ok(soft.mesh.triangles > hard.mesh.triangles * 1.8, 'a shell per piece');
  const ops = [...soft.mesh.groups.values()].map((g) => g.tex.material?.opacity).filter((x) => x !== undefined);
  assert.ok(ops.length >= 2 && ops.every((o) => o > 0 && o < 1), `opacities ${ops}`);
  assert.ok([...soft.mesh.groups.values()].every((g) => !g.tex.material || g.tex.material.blend), 'alpha blended');
  assert.equal(soft.markers.find((m) => m.kind === 'fx').data.fx.soft, 0.8, 'the runtime gets soft too');
  // additive effects ignore soft
  const ex = built({ type: 'fx', kind: 'exhaust', soft: 1 });
  assert.ok([...ex.mesh.groups.values()].every((g) => g.tex.material?.additive));
});

test('U1: every art_hud argument is declared in its schema (a client that strips undeclared arguments keeps them)', async () => {
  const { HUD_TOOL } = await import('../src/hud/index.js');
  const { ARGS } = await import('../src/hud/ops.js');
  const props = Object.keys(HUD_TOOL.inputSchema.properties);
  const missing = [...new Set(Object.values(ARGS).flat())].filter((k) => !props.includes(k));
  assert.deepEqual(missing, []);
});
