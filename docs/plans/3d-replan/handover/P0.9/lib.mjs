// P0.9 inspection helpers. Not product code. Reads downloaded human data (OBJ, MakeHuman targets,
// skeleton and weight JSON, glTF/GLB) and draws plain orthographic renders to PNG with a small
// software rasteriser (flat neutral light, optional wireframe of the source polygons).
// Every path comes in as an argument; nothing here names a local folder.
import fs from 'node:fs';
import zlib from 'node:zlib';

// ---------- OBJ ----------
export function readObj(file) {
  const v = [];
  const vt = [];
  const faces = []; // { v:[i..], t:[i..], g }
  let g = '';
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.startsWith('v ')) { const p = line.split(/\s+/); v.push([+p[1], +p[2], +p[3]]); }
    else if (line.startsWith('vt ')) { const p = line.split(/\s+/); vt.push([+p[1], +p[2]]); }
    else if (line.startsWith('g ')) g = line.slice(2).trim();
    else if (line.startsWith('f ')) {
      const p = line.trim().split(/\s+/).slice(1);
      faces.push({ v: p.map((s) => +s.split('/')[0] - 1), t: p.map((s) => +(s.split('/')[1] || 0) - 1), g });
    }
  }
  return { v, vt, faces };
}

// ---------- MakeHuman target: lines "index dx dy dz" ----------
export function readTarget(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || line[0] === '#') continue;
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    out.push([+p[0], +p[1], +p[2], +p[3]]);
  }
  return out;
}

export function applyTargets(base, list) {
  const v = base.map((p) => p.slice());
  for (const [file, w] of list) {
    if (!w) continue;
    for (const [i, dx, dy, dz] of readTarget(file)) { v[i][0] += w * dx; v[i][1] += w * dy; v[i][2] += w * dz; }
  }
  return v;
}

// ---------- glTF / GLB ----------
export function readGltf(file) {
  let json;
  let bin = null;
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) === 0x46546c67) {
    let off = 12;
    while (off < buf.length) {
      const len = buf.readUInt32LE(off);
      const type = buf.readUInt32LE(off + 4);
      const chunk = buf.subarray(off + 8, off + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
      else bin = chunk;
      off += 8 + len;
    }
  } else json = JSON.parse(buf.toString('utf8'));
  const dir = file.replace(/[\\/][^\\/]*$/, '');
  const buffers = (json.buffers || []).map((b, i) => (b.uri ? fs.readFileSync(dir + '/' + decodeURIComponent(b.uri)) : bin));
  const sizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const ctor = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  function accessor(i) {
    const a = json.accessors[i];
    const n = sizes[a.type];
    const C = ctor[a.componentType];
    const out = new Array(a.count);
    if (a.bufferView === undefined) { for (let k = 0; k < a.count; k++) out[k] = new Array(n).fill(0); return out; }
    const bv = json.bufferViews[a.bufferView];
    const b = buffers[bv.buffer];
    const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const stride = bv.byteStride || n * C.BYTES_PER_ELEMENT;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const rd = {
      5120: (o) => dv.getInt8(o), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true),
      5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5126: (o) => dv.getFloat32(o, true),
    }[a.componentType];
    for (let k = 0; k < a.count; k++) {
      const e = new Array(n);
      for (let c = 0; c < n; c++) e[c] = rd(base + k * stride + c * C.BYTES_PER_ELEMENT);
      out[k] = e;
    }
    return out;
  }
  return { json, accessor };
}

export function mat4FromNode(n) {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation || [0, 0, 0];
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
export function mul4(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
export function xf(m, p) {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
}
export function worldMatrices(json) {
  const W = new Array(json.nodes.length);
  const parent = new Array(json.nodes.length).fill(-1);
  json.nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const get = (i) => W[i] || (W[i] = parent[i] < 0 ? mat4FromNode(json.nodes[i]) : mul4(get(parent[i]), mat4FromNode(json.nodes[i])));
  json.nodes.forEach((_, i) => get(i));
  return { W, parent };
}

// ---------- topology ----------
export function edgeStats(faces, nv) {
  const em = new Map();
  for (const f of faces) for (let k = 0; k < f.length; k++) {
    const a = f[k]; const b = f[(k + 1) % f.length];
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    em.set(key, (em.get(key) || 0) + 1);
  }
  let boundary = 0; let nonManifold = 0;
  const bEdges = [];
  for (const [k, c] of em) { if (c === 1) { boundary++; bEdges.push([Math.floor(k / 1e6), k % 1e6]); } else if (c > 2) nonManifold++; }
  // boundary loops
  const adj = new Map();
  for (const [a, b] of bEdges) { (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a); }
  const seen = new Set(); const loops = [];
  for (const s of adj.keys()) {
    if (seen.has(s)) continue;
    const stack = [s]; const comp = [];
    seen.add(s);
    while (stack.length) { const x = stack.pop(); comp.push(x); for (const y of adj.get(x)) if (!seen.has(y)) { seen.add(y); stack.push(y); } }
    loops.push(comp);
  }
  // components by faces
  const par = new Int32Array(nv).map((_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const f of faces) for (let k = 1; k < f.length; k++) { const a = find(f[0]); const b = find(f[k]); if (a !== b) par[a] = b; }
  const roots = new Map();
  for (const f of faces) { const r = find(f[0]); roots.set(r, (roots.get(r) || 0) + 1); }
  return { edges: em.size, boundary, nonManifold, loops, components: [...roots.values()].sort((a, b) => b - a) };
}

export function vertexAdjacency(faces) {
  const adj = new Map();
  const add = (a, b) => { (adj.get(a) || adj.set(a, new Set()).get(a)).add(b); };
  for (const f of faces) for (let k = 0; k < f.length; k++) { const a = f[k]; const b = f[(k + 1) % f.length]; add(a, b); add(b, a); }
  return adj;
}

// Rings round a seed set: ring k = vertices at graph distance k. For each ring, how many vertices
// have exactly two neighbours in the same ring (a clean closed edge loop has all of them).
export function rings(adj, seed, maxK) {
  const dist = new Map(); let front = [...seed]; seed.forEach((s) => dist.set(s, 0));
  const out = [];
  for (let k = 0; k <= maxK; k++) {
    const ring = new Set(front);
    let clean = 0;
    for (const x of ring) { let c = 0; for (const y of adj.get(x) || []) if (ring.has(y)) c++; if (c === 2) clean++; }
    out.push({ k, n: ring.size, clean });
    const next = [];
    for (const x of front) for (const y of adj.get(x) || []) if (!dist.has(y)) { dist.set(y, k + 1); next.push(y); }
    front = next;
  }
  return out;
}

// ---------- vector helpers ----------
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mean = (ps) => scl(ps.reduce((s, p) => add3(s, p), [0, 0, 0]), 1 / ps.length);

// view from yaw (degrees, 0 = looking at the model's front which faces +Z) and pitch
export function viewYaw(yawDeg, pitchDeg = 0) {
  const y = (yawDeg * Math.PI) / 180; const p = (pitchDeg * Math.PI) / 180;
  const eye = [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)]; // camera direction from target
  const f = scl(eye, -1);
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  return { f, r, u };
}
export function viewFrom(forward, upHint) {
  const f = norm(forward);
  const r = norm(cross(f, upHint));
  const u = cross(r, f);
  return { f, r, u };
}

// ---------- rasteriser ----------
// mesh: { v: [[x,y,z]], faces: [[i..]] }, view {f,r,u}, fit: vertex index list or null,
// size [w,h], wire: bool, color [r,g,b] 0..1
export function render(mesh, view, opts = {}) {
  const W = opts.size?.[0] || 600; const H = opts.size?.[1] || 600;
  const { f, r, u } = view;
  const P = mesh.v.map((p) => [dot(p, r), dot(p, u), dot(p, f)]);
  const fitIdx = opts.fit || mesh.v.map((_, i) => i);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const i of fitIdx) { const p = P[i]; x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const m = opts.margin ?? 0.06;
  const s = Math.min((W * (1 - 2 * m)) / (x1 - x0), (H * (1 - 2 * m)) / (y1 - y0));
  const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
  const S = P.map((p) => [W / 2 + (p[0] - cx) * s, H / 2 - (p[1] - cy) * s, p[2]]);
  const z = new Float32Array(W * H).fill(Infinity);
  const img = new Uint8Array(W * H * 3);
  const bg = opts.bg || [0.78, 0.79, 0.8];
  for (let i = 0; i < W * H; i++) { img[i * 3] = bg[0] * 255; img[i * 3 + 1] = bg[1] * 255; img[i * 3 + 2] = bg[2] * 255; }
  const L = norm(add3(add3(scl(f, -1), scl(u, 0.55)), scl(r, -0.35))); // key from camera side, upper left
  const col = opts.color || [0.74, 0.72, 0.7];
  const fcols = opts.faceColors;
  mesh.faces.forEach((poly, fi) => {
    const a = mesh.v[poly[0]];
    let n = [0, 0, 0];
    for (let k = 1; k + 1 < poly.length; k++) n = add3(n, cross(sub(mesh.v[poly[k]], a), sub(mesh.v[poly[k + 1]], a)));
    n = norm(n);
    const lam = Math.abs(dot(n, L));
    const shade = 0.28 + 0.72 * lam;
    const c = fcols?.[fi] || col;
    const rgb = [c[0] * shade, c[1] * shade, c[2] * shade].map((x) => Math.max(0, Math.min(255, Math.round(x * 255))));
    for (let k = 1; k + 1 < poly.length; k++) tri(S[poly[0]], S[poly[k]], S[poly[k + 1]], rgb);
  });
  function tri(A, B, C, rgb) {
    const minx = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))); const maxx = Math.min(W - 1, Math.ceil(Math.max(A[0], B[0], C[0])));
    const miny = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))); const maxy = Math.min(H - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    if (Math.abs(area) < 1e-12) return;
    for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
      const px = x + 0.5; const py = y + 0.5;
      const w0 = ((B[0] - px) * (C[1] - py) - (B[1] - py) * (C[0] - px)) / area;
      const w1 = ((C[0] - px) * (A[1] - py) - (C[1] - py) * (A[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const d = w0 * A[2] + w1 * B[2] + w2 * C[2];
      const o = y * W + x;
      if (d < z[o]) { z[o] = d; img[o * 3] = rgb[0]; img[o * 3 + 1] = rgb[1]; img[o * 3 + 2] = rgb[2]; }
    }
  }
  if (opts.wire) {
    const depthRange = (Math.max(...S.map((p) => p[2])) - Math.min(...S.map((p) => p[2]))) || 1;
    const eps = opts.wireEps ?? depthRange * 0.004;
    const wc = opts.wireColor || [20, 30, 45];
    for (const poly of mesh.faces) for (let k = 0; k < poly.length; k++) {
      const A = S[poly[k]]; const B = S[poly[(k + 1) % poly.length]];
      const n = Math.ceil(Math.max(Math.abs(B[0] - A[0]), Math.abs(B[1] - A[1]))) + 1;
      for (let t = 0; t <= n; t++) {
        const x = Math.round(A[0] + ((B[0] - A[0]) * t) / n - 0.5); const y = Math.round(A[1] + ((B[1] - A[1]) * t) / n - 0.5);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const d = A[2] + ((B[2] - A[2]) * t) / n; const o = y * W + x;
        if (d <= z[o] + eps) { img[o * 3] = wc[0]; img[o * 3 + 1] = wc[1]; img[o * 3 + 2] = wc[2]; }
      }
    }
  }
  return { w: W, h: H, img, scale: s };
}

// grid of renders into one image
export function sheet(tiles, cols, gap = 4) {
  const tw = tiles[0].w; const th = tiles[0].h;
  const rows = Math.ceil(tiles.length / cols);
  const w = cols * tw + (cols + 1) * gap; const h = rows * th + (rows + 1) * gap;
  const img = new Uint8Array(w * h * 3).fill(40);
  tiles.forEach((t, i) => {
    const ox = gap + (i % cols) * (tw + gap); const oy = gap + Math.floor(i / cols) * (th + gap);
    for (let y = 0; y < th; y++) img.set(t.img.subarray(y * tw * 3, (y + 1) * tw * 3), ((oy + y) * w + ox) * 3);
  });
  return { w, h, img };
}

// ---------- PNG ----------
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function writePng(file, { w, h, img }) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; Buffer.from(img.buffer, img.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// bounding box
export function bbox(ps) {
  const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of ps) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  return { lo, hi, size: sub(hi, lo) };
}
