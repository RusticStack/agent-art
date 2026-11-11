// Read a delivered .glb: node tree, world-space triangles per node, bounds, materials, image hashes.
// The benchmark scores THIS file (what the subject delivered), not the workspace model it came from.
import crypto from 'node:crypto';
import { parseGLB, readAccessor } from '../../src/gltfvalidate.js';

const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Column-major 4x4 multiply a*b. */
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function local(n) {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix;
  const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

/**
 * -> {json, nodes:[{index, name, parent (index|null), children, mesh?, own_triangles, world:[16], socket?}], triangles,
 *     materials, images:[sha1], bounds:{min,max,size}, tris(index) -> Float64Array of world xyz x 9 per triangle}
 */
export function readModel(buf) {
  const { json, bin } = parseGLB(buf);
  const src = json.nodes || [];
  const nodes = src.map((n, i) => ({ index: i, name: n.name ?? `node_${i}`, parent: null, children: n.children || [], mesh: n.mesh, own_triangles: 0, world: IDENT, socket: n.extras?.socket ?? null, local: local(n) }));
  for (const n of nodes) for (const c of n.children) if (nodes[c]) nodes[c].parent = n.index;
  const roots = (json.scenes?.[json.scene ?? 0]?.nodes) || nodes.filter((n) => n.parent === null).map((n) => n.index);
  const stack = roots.map((r) => [r, IDENT]);
  while (stack.length) {
    const [i, pm] = stack.pop();
    const n = nodes[i];
    if (!n) continue;
    n.world = mul(pm, n.local);
    for (const c of n.children) stack.push([c, n.world]);
  }
  const cache = new Map();
  const meshTris = (mi) => {
    if (cache.has(mi)) return cache.get(mi);
    const out = [];
    for (const p of json.meshes?.[mi]?.primitives || []) {
      if ((p.mode ?? 4) !== 4 || p.attributes?.POSITION === undefined) continue;
      const pos = readAccessor(json, bin, p.attributes.POSITION);
      const idx = p.indices !== undefined ? readAccessor(json, bin, p.indices) : Array.from({ length: pos.length / 3 }, (_, i) => i);
      for (let i = 0; i + 2 < idx.length; i += 3) for (let k = 0; k < 3; k++) { const v = idx[i + k] * 3; out.push(pos[v], pos[v + 1], pos[v + 2]); }
    }
    const arr = Float64Array.from(out);
    cache.set(mi, arr);
    return arr;
  };
  let triangles = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const worldTris = new Map();
  for (const n of nodes) {
    if (n.mesh === undefined) continue;
    const local_ = meshTris(n.mesh);
    n.own_triangles = local_.length / 9;
    triangles += n.own_triangles;
    const w = new Float64Array(local_.length);
    for (let i = 0; i < local_.length; i += 3) {
      const p = apply(n.world, [local_[i], local_[i + 1], local_[i + 2]]);
      w[i] = p[0]; w[i + 1] = p[1]; w[i + 2] = p[2];
      for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
    }
    worldTris.set(n.index, w);
  }
  if (min[0] === Infinity) { min.fill(0); max.fill(0); }
  const images = (json.images || []).map((im) => {
    const v = json.bufferViews?.[im.bufferView];
    return v && bin ? crypto.createHash('sha1').update(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)).digest('hex').slice(0, 12) : null;
  });
  const position = (n) => [n.world[12], n.world[13], n.world[14]];
  const primitivesOf = (i) => {
    const n = nodes[i];
    return n && n.mesh !== undefined ? json.meshes?.[n.mesh]?.primitives || [] : [];
  };
  return {
    /** The material definitions used by the primitives of a node. */
    materialsOf(i) { return primitivesOf(i).map((p) => json.materials?.[p.material]).filter(Boolean); },
    json, nodes, triangles, materials: (json.materials || []).length, images,
    bounds: { min, max, size: max.map((v, i) => v - min[i]) },
    tris: (i) => worldTris.get(i) || new Float64Array(0),
    position,
    subtree(i) { const out = [i]; for (const c of nodes[i]?.children || []) out.push(...this.subtree(c)); return out; },
  };
}

/** Compare a delivered model with the scorer's own export of the workspace model. -> {ok, diffs[]} */
export function compareModels(delivered, current, tol = 0.02) {
  const diffs = [];
  const names = (m) => m.nodes.map((n) => n.name).sort();
  const a = names(delivered), b = names(current);
  if (a.join('|') !== b.join('|')) {
    const missing = b.filter((n) => !a.includes(n)), extra = a.filter((n) => !b.includes(n));
    diffs.push(`node names differ (missing in the delivered file: ${missing.slice(0, 5).join(', ') || '-'}; only in the delivered file: ${extra.slice(0, 5).join(', ') || '-'})`);
  }
  if (delivered.triangles !== current.triangles) diffs.push(`triangles ${delivered.triangles} delivered vs ${current.triangles} in the model`);
  const diag = Math.hypot(...current.bounds.size) || 1;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(delivered.bounds.min[k] - current.bounds.min[k]) > tol * diag || Math.abs(delivered.bounds.max[k] - current.bounds.max[k]) > tol * diag) { diffs.push(`bounds differ on axis ${'xyz'[k]} (${delivered.bounds.min[k].toFixed(3)}..${delivered.bounds.max[k].toFixed(3)} delivered vs ${current.bounds.min[k].toFixed(3)}..${current.bounds.max[k].toFixed(3)} model)`); break; }
  }
  if (delivered.images.join() !== current.images.join()) diffs.push('texture images differ from the model\'s current atlas (painted or changed after the export?)');
  return { ok: diffs.length === 0, diffs };
}
