// Spike S4 test meshes. Every entry builds a plain (per-part textures, no atlas) Mesh the way
// modelops builds it, so the in-house unwrap sees exactly what art_model sees.
//   buildCase(name) -> { name, kind, mesh, anchor, notes }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../../../../../src/engine.js';
import { buildModel, Mesh } from '../../../../../src/model3d.js';
import { texResolver, modelDefs } from '../../../../../src/modelops.js';
import { anchorOf } from '../../../../../src/uvops.js';
import { voxelRemesh } from '../../../../../src/remesh.js';
import { UV_MODELS, drawTextures } from '../../../../../test/fixtures/uv-corpus.js';

let engine = null;
function eng() {
  if (!engine) {
    // scratch home: never touch ~/.agent-art
    engine = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-s4-')) });
    drawTextures(engine);
  }
  return engine;
}
function plain(def) {
  const e = eng(), tex = texResolver(e);
  const b = buildModel(def, { tex, getModel: (n) => modelDefs(e).get(n) });
  return { mesh: b.mesh, anchor: anchorOf(def, b), built: b };
}
function viaEngine(name, args) {
  const e = eng();
  e.run('model_create', { name, unwrap: false, ...args });
  const def = modelDefs(e).get(name);
  return plain(def);
}
const tris = (mesh) => [...mesh.groups.values()].filter((g) => !g.overlay && g.faces).reduce((s, g) => s + g.idx.length / 3, 0);

/** The "hand" stand-in: a palm plus five fingers and a thumb (revolved tapering capsules), unioned by a voxel remesh. */
function handParts(k = 5) {
  const K = (a) => a.map((v) => v * k);
  const finger = (len, r, at, rot) => ({ type: 'revolve', profile: [[0, 0], [r * 0.9 * k, 0.6 * k], [r * k, len * 0.1 * k], [r * 0.85 * k, len * 0.5 * k], [r * 0.9 * k, len * 0.75 * k], [r * 0.7 * k, len * 0.95 * k], [0, len * k]], segments: 24, smooth: true, at: K(at), rotate: rot, texture: 'stone' });
  const parts = [{ type: 'revolve', profile: [[0, 0], [14 * k, 1 * k], [18 * k, 6 * k], [18 * k, 30 * k], [15 * k, 40 * k], [0, 42 * k]], segments: 32, smooth: true, at: [0, 0, 0], scale: [1, 1, 0.45], texture: 'stone' }];
  const xs = [-13, -4.5, 4.5, 13];
  const ls = [38, 46, 44, 34];
  xs.forEach((x, i) => parts.push(finger(ls[i], 4.2, [x, 38, 0], [0, 0, 0])));
  parts.push(finger(32, 5, [-18, 8, 0], [0, 0, 52]));
  return parts;
}
function remeshed(parts, resolution, opts = {}) {
  const { mesh } = plain({ name: 'h', origin: 'bottom', parts });
  const r = voxelRemesh(mesh, { resolution, simplify: opts.simplify ?? false, maxCells: 80e6 });
  return r.mesh;
}

export const CASES = {
  // (a) the UV corpus
  column: { kind: 'corpus', make: () => plain({ name: 'column', ...UV_MODELS.column }) },
  column_static: { kind: 'corpus', make: () => plain({ name: 'column_static', ...UV_MODELS.column_static }) },
  arch: { kind: 'corpus', make: () => plain({ name: 'arch', ...UV_MODELS.arch }) },
  crate: { kind: 'corpus', make: () => plain({ name: 'crate', ...UV_MODELS.crate }) },
  hull_section: { kind: 'corpus', make: () => plain({ name: 'hull_section', ...UV_MODELS.hull }) },
  boxes: { kind: 'corpus', make: () => plain({ name: 'boxes', ...UV_MODELS.boxes }) },
  // (b) curved ship hulls (the `hull` part type)
  hull_fighter: { kind: 'hull', make: () => plain({ name: 'hull_fighter', origin: 'bottom', parts: [{ type: 'hull', length: 320, width: 96, height: 48, plan: [[0, 20], [0.4, 44], [0.7, 40], [1, 4]], profile: [[0, 30, 4], [0.5, 40, 0], [1, 14, 10]], sections: [[0, 'hex'], [0.55, 2.6], [0.9, 'wedge']], rings: 24, segments: 24, texture: 'plate' }] }) },
  hull_smooth: { kind: 'hull', make: () => plain({ name: 'hull_smooth', origin: 'bottom', parts: [{ type: 'hull', length: 320, width: 96, height: 56, plan: [[0, 16], [0.25, 46], [0.8, 46], [1, 10]], profile: [[0, 30, 6], [0.3, 52, 4], [0.8, 50, 4], [1, 26, 8]], section: 2.2, rings: 36, segments: 36, texture: 'plate' }] }) },
  // (c) the ship templates that exceed today's automatic atlas
  fighter: { kind: 'template', make: () => viaEngine('fighter', { template: 'fighter', seed: 3 }) },
  gunship: { kind: 'template', make: () => viaEngine('gunship', { template: 'gunship' }) },
  // (d) organic: limb (single smooth sweep) and hand (voxel-remeshed union of capsules)
  limb: { kind: 'organic', make: () => plain({ name: 'limb', origin: 'bottom', parts: [{ type: 'sweep', path: [[0, 0, 0], [24, 120, 16], [56, 248, -8], [64, 384, 24]], curve: 'catmull', segments: 40, r: 44, r_end: 20, sides: 24, texture: 'stone' }, { type: 'revolve', profile: [[0, 0], [28, 4], [36, 24], [32, 56], [0, 64]], segments: 24, smooth: true, at: [64, 376, 24], texture: 'stone' }] }) },
  hand_3k: { kind: 'organic', make: () => ({ mesh: remeshed(handParts(), 31), anchor: [0, 0, 0] }) },
  hand_10k: { kind: 'organic', make: () => ({ mesh: remeshed(handParts(), 57), anchor: [0, 0, 0] }) },
  hand_20k: { kind: 'organic', make: () => ({ mesh: remeshed(handParts(), 80), anchor: [0, 0, 0] }) },
  // (e) ~100k triangles for timing
  hand_100k: { kind: 'big', make: () => ({ mesh: remeshed(handParts(), 180), anchor: [0, 0, 0] }) },
};

export function buildCase(name) {
  const c = CASES[name];
  if (!c) throw new Error(`unknown case ${name} (${Object.keys(CASES).join(', ')})`);
  const t0 = performance.now();
  const r = c.make();
  return { name, kind: c.kind, mesh: r.mesh, anchor: r.anchor, triangles: tris(r.mesh), buildMs: performance.now() - t0 };
}
export { Mesh };
