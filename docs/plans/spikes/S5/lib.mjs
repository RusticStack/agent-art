// S5 shared helpers: manifold-3d init, in-house Mesh <-> manifold Mesh conversion (with per-triangle
// source face ids, per-input/per-material runs and UV vertex properties), fixtures, metrics.
import crypto from 'node:crypto';
import { Mesh, buildModel } from '../../../../src/model3d.js';
import { soupOf, manifoldReport, edgeMap, ekey } from '../../../../src/meshkit.js';
import { meshFromTris } from '../../../../src/meshkit.js';
import * as FX from '../../../../src/meshfixtures.js';

export { FX, Mesh, manifoldReport };

// ---------- manifold init ----------
let W = null;
export async function initManifold() {
  if (W) return W;
  const t0 = performance.now();
  const { default: Module } = await import('manifold-3d');
  const t1 = performance.now();
  const wasm = await Module();
  wasm.setup();
  const t2 = performance.now();
  W = wasm; W.initMs = { import: t1 - t0, instantiate: t2 - t1 };
  return W;
}

// ---------- metrics on in-house meshes ----------
export function volume(m) {
  const S = soupOf(m);
  let v = 0;
  for (let t = 0; t < S.nt; t++) {
    const a = S.T[t * 3] * 3, b = S.T[t * 3 + 1] * 3, c = S.T[t * 3 + 2] * 3, P = S.P;
    v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  return v;
}
export const triCount = (m) => { let n = 0; for (const g of m.groups.values()) if (!g.overlay) n += g.idx.length / 3; return n; };
/** Exact content hash of a Mesh (float64 positions / uvs, indices, face tags) for determinism checks. */
export function hashMesh(m) {
  const h = crypto.createHash('md5');
  for (const g of m.groups.values()) {
    h.update(g.tex.key);
    h.update(Float64Array.from(g.pos)); h.update(Float64Array.from(g.uv)); h.update(Uint32Array.from(g.idx));
    if (g.faces) h.update(JSON.stringify(g.faces.map((f) => [f.i, f.ic, f.tag ?? null, f.pid ?? null])));
  }
  return h.digest('hex').slice(0, 16);
}
export function bounds(m) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = g.pos[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
  return { min: mn, max: mx };
}
export function translate(m, d) {
  for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) g.pos[i + k] += d[k];
  return m;
}
/** Move so the bounding-box centre sits at c. */
export function centerAt(m, c) { const b = bounds(m); return translate(m, [0, 1, 2].map((k) => c[k] - (b.min[k] + b.max[k]) / 2)); }

// ---------- fixtures from real parts ----------
const texCtx = () => {
  const cache = new Map();
  const tex = (ref) => { const k = typeof ref === 'string' ? ref : JSON.stringify(ref); if (!cache.has(k)) cache.set(k, { key: k, name: 't', width: 8, height: 8, data: new Uint8ClampedArray(256).fill(160) }); return cache.get(k); };
  return { tex, getModel: () => { throw new Error('no models'); } };
};
export const part = (p) => buildModel({ name: 'm', parts: [p] }, texCtx()).mesh;
export const cylinderMesh = (r, h, segments, color = '#b08850') => part({ type: 'cylinder', r, h, segments, color, center: true });
export const hullMesh = (o = {}) => part({ type: 'hull', length: 256, width: 64, height: 40, rings: 24, segments: 24, ...o });
/** Copy of a mesh without the faces for which drop(face) is true (an open shell). */
export function dropFaces(m, drop) {
  const out = m.clone();
  for (const g of out.groups.values()) {
    if (!g.faces) continue;
    const idx = [], faces = [];
    for (const f of g.faces) { if (drop(f)) continue; const i0 = idx.length; for (let i = f.i; i < f.i + f.ic; i++) idx.push(g.idx[i]); faces.push({ ...f, i: i0 }); }
    g.idx = idx; g.faces = faces;
  }
  return out;
}
/** Give every face record of the mesh a source tag: `${label}:${faceNumber}` (faces are numbered in group order). */
export function tagFaces(m, label) {
  let n = 0;
  for (const g of m.groups.values()) if (g.faces) for (const f of g.faces) f.tag = `${label}:${n++}`;
  return m;
}

// ---------- in-house Mesh -> manifold Mesh ----------
/**
 * Convert one or more in-house meshes ("inputs") into manifold Mesh objects.
 * opts.props: carry UV as vertex properties 3,4 (else positions only); opts.faceIds: pass a unique
 * faceID per source face record. Each (input, material group) gets its own runOriginalID.
 * -> {meshes: [wasm Mesh per input], table: {runs: Map origId -> {input, g, tex}, faces: [{input, rec}]}, ms}
 */
export function toManifoldMeshes(inputs, opts = {}) {
  const { props = true, faceIds = true } = opts;
  const t0 = performance.now();
  const faceTable = [];
  const runInfo = new Map();
  const baseId = W.Manifold.reserveIDs(inputs.reduce((s, m) => s + [...m.groups.values()].filter((g) => !g.overlay && g.faces && g.idx.length).length, 0));
  let nextRun = 0;
  const meshes = inputs.map((mesh, input) => {
    const S = soupOf(mesh);
    const { P, T, nt, np } = S;
    const numProp = props ? 5 : 3;
    // vertex = (point, uv) pair; chain per point
    const head = new Int32Array(np).fill(-1);
    let vp = new Float32Array(Math.max(16, np * numProp * 2)), vn = new Int32Array(Math.max(16, np * 2)), nv = 0;
    const vertOf = (pid, u, v) => {
      for (let k = head[pid]; k >= 0; k = vn[k]) if (!props || (vp[k * numProp + 3] === u && vp[k * numProp + 4] === v)) return k;
      if (nv * numProp + numProp > vp.length) { const n2 = new Float32Array(vp.length * 2); n2.set(vp); vp = n2; const n3 = new Int32Array(vn.length * 2); n3.set(vn); vn = n3; }
      const k = nv++;
      vp[k * numProp] = P[pid * 3]; vp[k * numProp + 1] = P[pid * 3 + 1]; vp[k * numProp + 2] = P[pid * 3 + 2];
      if (props) { vp[k * numProp + 3] = u; vp[k * numProp + 4] = v; }
      vn[k] = head[pid]; head[pid] = k;
      return k;
    };
    // runs: sort triangles by material group
    const nG = S.groups.length;
    const order = new Int32Array(nt), cnt = new Int32Array(nG + 1);
    for (let t = 0; t < nt; t++) cnt[S.G[t] + 1]++;
    for (let g = 0; g < nG; g++) cnt[g + 1] += cnt[g];
    const pos = cnt.slice();
    for (let t = 0; t < nt; t++) order[pos[S.G[t]]++] = t;
    const triVerts = new Uint32Array(nt * 3), faceID = new Uint32Array(nt);
    const faceIdOf = new Map();
    const pidOfTri = (t, k) => T[t * 3 + k];
    for (let i = 0; i < nt; i++) {
      const t = order[i];
      for (let k = 0; k < 3; k++) triVerts[i * 3 + k] = vertOf(pidOfTri(t, k), props ? Math.fround(S.UV[t * 6 + k * 2]) : 0, props ? Math.fround(S.UV[t * 6 + k * 2 + 1]) : 0);
      const rec = S.F[t];
      let id = faceIdOf.get(rec);
      if (id === undefined) { id = faceTable.length; faceIdOf.set(rec, id); faceTable.push({ input, rec }); }
      faceID[i] = id;
    }
    const runIdx = [], runOrig = [];
    for (let g = 0; g < nG; g++) if (cnt[g + 1] > cnt[g]) { runIdx.push(cnt[g] * 3); runOrig.push(baseId + nextRun); runInfo.set(baseId + nextRun, { input, g, tex: S.groups[g].tex }); nextRun++; }
    // merge vectors: all vertices sharing a point merge into the first of the chain
    const from = [], to = [];
    for (let p = 0; p < np; p++) { let first = -1; for (let k = head[p]; k >= 0; k = vn[k]) { if (first < 0) first = k; else { from.push(k); to.push(first); } } }
    const opt = { numProp, vertProperties: vp.slice(0, nv * numProp), triVerts, runIndex: Uint32Array.from(runIdx), runOriginalID: Uint32Array.from(runOrig) };
    if (faceIds) opt.faceID = faceID;
    if (from.length) { opt.mergeFromVert = Uint32Array.from(from); opt.mergeToVert = Uint32Array.from(to); }
    return new W.Mesh(opt);
  });
  return { meshes, table: { runs: runInfo, faces: faceTable }, ms: performance.now() - t0 };
}

/** manifold Mesh -> in-house Mesh. Faces get tag `${input}:${local face index}` of their source face (and keep its pid). */
export function fromManifoldMesh(mesh, table, inputLabels = ['A', 'B'], opts = {}) {
  const { props = true } = opts;
  const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts, fid = mesh.faceID;
  const nt = mesh.numTri;
  // texture groups = (input, g) pairs
  const gIndex = new Map(), groups = [];
  for (const [, ri] of table.runs) { const k = `${ri.input}:${ri.g}`; if (!gIndex.has(k)) { gIndex.set(k, groups.length); groups.push({ tex: ri.tex }); } }
  const recOf = new Map();
  const fOf = (id) => {
    let f = recOf.get(id);
    if (!f) { const s = table.faces[id]; f = { pid: s?.rec?.pid, tag: s?.rec?.tag ?? (s ? `${inputLabels[s.input]}:${id}` : `?:${id}`) }; recOf.set(id, f); }
    return f;
  };
  const tris = [];
  const nRun = mesh.runOriginalID.length;
  for (let r = 0; r < nRun; r++) {
    const ri = table.runs.get(mesh.runOriginalID[r]);
    const g = gIndex.get(`${ri.input}:${ri.g}`);
    const a = mesh.runIndex[r] / 3, b = mesh.runIndex[r + 1] / 3;
    for (let t = a; t < b; t++) {
      const p = [], uv = [];
      for (let k = 0; k < 3; k++) { const v = tv[t * 3 + k]; p.push([vp[v * np], vp[v * np + 1], vp[v * np + 2]]); uv.push(props ? [vp[v * np + 3], vp[v * np + 4]] : [0, 0]); }
      tris.push({ p, uv, g, f: fOf(fid[t]) });
    }
  }
  return meshFromTris(tris, groups);
}

/** hash of raw manifold mesh arrays (determinism). */
export function hashManifoldMesh(m, base = 0) {
  const h = crypto.createHash('md5');
  h.update(m.vertProperties); h.update(m.triVerts);
  if (m.faceID) h.update(m.faceID);
  h.update(Uint32Array.from(m.runOriginalID, (x) => x - base)); h.update(m.runIndex);
  return h.digest('hex').slice(0, 16);
}

// ---------- intersection edges ----------
/** Edges of an in-house mesh whose two triangles carry different `tag` prefixes (input label before ':'). -> [[p,q], ...] */
export function crossInputEdges(mesh) {
  const S = soupOf(mesh, { quant: 1e4 });
  const E = edgeMap(S.T, S.np);
  const lab = (t) => { const f = S.F[t]; return f && f.tag ? String(f.tag).split(':')[0] : null; };
  const out = [];
  for (const [key, l] of E) {
    if (l.length !== 2) continue;
    const a = lab(l[0]), b = lab(l[1]);
    if (a && b && a !== b) { const i = Math.floor(key / S.np), j = key % S.np; out.push([[S.P[i * 3], S.P[i * 3 + 1], S.P[i * 3 + 2]], [S.P[j * 3], S.P[j * 3 + 1], S.P[j * 3 + 2]]]); }
  }
  return out;
}

export const hash01 = (i, s = 1) => { let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(s + 0x632be5ab, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };
export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
