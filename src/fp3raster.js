// fp3 render core: the first-person perspective camera (own focal length from a vertical fov), real
// near-plane polygon clipping, and a deferred G-buffer rasterizer (depth, triangle, barycentrics per
// subsample) resolved by coverage vote into per-pixel attributes (depth, material, eye normal,
// object-space rest position, class, segment, part, flat-face flag). Nothing is ever averaged:
// every attribute comes from one winning subsample. Units: eye space cm, x right, y up, -z forward;
// screen px y down. Matrices are 3x4 row-major arrays (model3d convention).
import { posedWorld } from './modelrig.js';
import { mat3OfRGB } from './fp3style.js';

const D2R = Math.PI / 180;

/** Viewmodel camera: vertical fov (deg), near plane (cm). */
export function cam3(W, H, fov = 50, near = 3) {
  return { W, H, fov, near, f: H / 2 / Math.tan((fov * D2R) / 2), cx: W / 2, cy: H / 2 };
}
/** Eye point -> [sx, sy, depth]. */
export const proj3 = (c, p) => { const z = -p[2]; return [c.cx + (c.f * p[0]) / z, c.cy - (c.f * p[1]) / z, z]; };
/** Screen px + depth -> eye point. */
export const unproj3 = (c, sx, sy, d) => [((sx - c.cx) * d) / c.f, (-(sy - c.cy) * d) / c.f, -d];

/**
 * Sutherland-Hodgman against z = -near on a convex polygon of eye points; each vertex carries a
 * barycentric triple relative to the source triangle (attributes are interpolated through it).
 * In: [{p:[x,y,z], b:[b0,b1,b2]}]. Out: the clipped polygon (0..4 vertices for a triangle).
 */
export function clipNear(poly, near) {
  const out = [], zc = -near, n = poly.length;
  for (let i = 0; i < n; i++) {
    const A = poly[i], B = poly[(i + 1) % n];
    const ia = A.p[2] <= zc, ib = B.p[2] <= zc;
    if (ia) out.push(A);
    if (ia !== ib) {
      const t = (zc - A.p[2]) / (B.p[2] - A.p[2]);
      out.push({ p: [A.p[0] + (B.p[0] - A.p[0]) * t, A.p[1] + (B.p[1] - A.p[1]) * t, zc], b: [A.b[0] + (B.b[0] - A.b[0]) * t, A.b[1] + (B.b[1] - A.b[1]) * t, A.b[2] + (B.b[2] - A.b[2]) * t] });
    }
  }
  return out;
}

/**
 * Rasterize drawables (eye space) into a G-buffer W x H, ss x ss subsamples per pixel.
 * Drawable: {pos, nrm, rest (Float32Array per vertex xyz), idx (Uint32Array), mat (Int16Array per
 * tri), part (Uint16Array per tri, local ids), flat (Uint8Array per tri), seg? (Uint8Array per tri),
 * cls (number), parts: [{minor, thin}] (per local part id), tex? + uv? (decal: nearest texel,
 * alpha < 128 skipped, material from the texel colour)}.
 * Returns G: {W, H, cam, depth, mat, nrm, rest, cls, seg, part, flat, parts:[{minor, thin, cls}]}.
 */
export function rasterG(drawables, cam, opts = {}) {
  const { W, H } = cam, ss = Math.max(1, opts.ss ?? 2), SW = W * ss, SH = H * ss, N = SW * SH;
  const f = cam.f * ss, cx = cam.cx * ss, cy = cam.cy * ss, near = cam.near;
  const sdep = new Float32Array(N).fill(Infinity), stri = new Int32Array(N).fill(-1), sb0 = new Float32Array(N), sb1 = new Float32Array(N);
  // emitted triangle table: drawable, source tri, 3 corners x barycentric (rel. source tri)
  let tcap = 4096, tcount = 0, tD = new Int32Array(tcap), tT = new Int32Array(tcap), tB = new Float32Array(tcap * 9);
  const grow = () => { tcap *= 2; const a = new Int32Array(tcap), b = new Int32Array(tcap), c = new Float32Array(tcap * 9); a.set(tD); b.set(tT); c.set(tB); tD = a; tT = b; tB = c; };
  const parts = [], partBase = [];
  for (let di = 0; di < drawables.length; di++) {
    const d = drawables[di];
    partBase.push(parts.length);
    for (const p of d.parts || [{ minor: 99, thin: false }]) parts.push({ minor: p.minor, thin: !!p.thin, axis: p.axis, cls: d.cls });
  }
  const sx = [0, 0, 0, 0], sy = [0, 0, 0, 0], iz = [0, 0, 0, 0];
  const raster = (di, t, P) => {
    // P: polygon (3..4 verts) of {p, b}; fan triangulate
    for (let k = 0; k < P.length; k++) { const z = -P[k].p[2]; iz[k] = 1 / z; sx[k] = cx + (f * P[k].p[0]) / z; sy[k] = cy - (f * P[k].p[1]) / z; }
    for (let k = 1; k < P.length - 1; k++) {
      const a = 0, b = k, c = k + 1;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (!(area < -1e-9)) continue; // back-facing (y down) or degenerate
      if (tcount >= tcap) grow();
      const id = tcount++;
      tD[id] = di; tT[id] = t;
      for (const [j, v] of [[0, a], [1, b], [2, c]]) { tB[id * 9 + j * 3] = P[v].b[0]; tB[id * 9 + j * 3 + 1] = P[v].b[1]; tB[id * 9 + j * 3 + 2] = P[v].b[2]; }
      const bx0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), bx1 = Math.min(SW - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const by0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), by1 = Math.min(SH - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      if (bx0 > bx1 || by0 > by1) continue;
      const inv = 1 / area, d = drawables[di], tex = d.tex && d.tex.width * d.tex.height > 1 ? d.tex : null;
      for (let py = by0; py <= by1; py++) {
        const qy = py + 0.5;
        for (let px = bx0; px <= bx1; px++) {
          const qx = px + 0.5;
          const l0 = ((sx[c] - sx[b]) * (qy - sy[b]) - (sy[c] - sy[b]) * (qx - sx[b])) * inv;
          if (l0 < 0) continue;
          const l1 = ((sx[a] - sx[c]) * (qy - sy[c]) - (sy[a] - sy[c]) * (qx - sx[c])) * inv;
          if (l1 < 0) continue;
          const l2 = 1 - l0 - l1;
          if (l2 < 0) continue;
          const izp = l0 * iz[a] + l1 * iz[b] + l2 * iz[c], z = 1 / izp, o = py * SW + px;
          if (z >= sdep[o]) continue;
          const w0 = (l0 * iz[a]) / izp, w1 = (l1 * iz[b]) / izp;
          if (tex && !texelOpaque(d, t, tB, id, w0, w1)) continue;
          sdep[o] = z; stri[o] = id; sb0[o] = w0; sb1[o] = w1;
        }
      }
    }
  };
  const poly = [{ p: [0, 0, 0], b: [1, 0, 0] }, { p: [0, 0, 0], b: [0, 1, 0] }, { p: [0, 0, 0], b: [0, 0, 1] }];
  for (let di = 0; di < drawables.length; di++) {
    const { pos, idx } = drawables[di];
    for (let t = 0; t < idx.length; t += 3) {
      let any = false, all = true;
      for (let k = 0; k < 3; k++) {
        const v = idx[t + k] * 3, P = poly[k].p;
        P[0] = pos[v]; P[1] = pos[v + 1]; P[2] = pos[v + 2];
        if (P[2] <= -near) any = true; else all = false;
      }
      if (!any) continue;
      raster(di, t / 3, all ? poly : clipNear(poly, near));
    }
  }
  return resolve({ W, H, ss, cam, sdep, stri, sb0, sb1, tD, tT, tB, drawables, parts, partBase });
}

function texelOpaque(d, t, tB, id, w0, w1) {
  const [u, v] = uvAt(d, t, tB, id, w0, w1), T = d.tex;
  let tx = Math.floor(u * T.width) % T.width, ty = Math.floor(v * T.height) % T.height;
  if (tx < 0) tx += T.width; if (ty < 0) ty += T.height;
  return T.data[(ty * T.width + tx) * 4 + 3] >= 128;
}
function srcBary(tB, id, w0, w1) {
  const w2 = 1 - w0 - w1, o = id * 9;
  return [w0 * tB[o] + w1 * tB[o + 3] + w2 * tB[o + 6], w0 * tB[o + 1] + w1 * tB[o + 4] + w2 * tB[o + 7], w0 * tB[o + 2] + w1 * tB[o + 5] + w2 * tB[o + 8]];
}
function uvAt(d, t, tB, id, w0, w1) {
  const b = srcBary(tB, id, w0, w1), i0 = d.idx[t * 3] * 2, i1 = d.idx[t * 3 + 1] * 2, i2 = d.idx[t * 3 + 2] * 2;
  return [b[0] * d.uv[i0] + b[1] * d.uv[i1] + b[2] * d.uv[i2], b[0] * d.uv[i0 + 1] + b[1] * d.uv[i1 + 1] + b[2] * d.uv[i2 + 1]];
}

/** Coverage vote: subsamples -> pixels; attributes from the winner's subsample nearest the centre. */
function resolve(R) {
  const { W, H, ss, sdep, stri, sb0, sb1, tD, tT, tB, drawables, parts, partBase } = R, SW = W * ss, N = W * H;
  const G = {
    W, H, cam: R.cam, ss, parts,
    depth: new Float32Array(N).fill(Infinity), mat: new Int16Array(N).fill(-1), nrm: new Float32Array(N * 3), rest: new Float32Array(N * 3), rn: new Float32Array(N * 3),
    cls: new Uint8Array(N), seg: new Uint8Array(N), part: new Int32Array(N).fill(-1), flat: new Uint8Array(N),
  };
  const S = ss * ss, half = S / 2, cnt = new Map();
  // subsample order: nearest the pixel centre first (for ss 2 all four are equidistant: keep raster order)
  const order = [];
  for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) order.push([i, j, Math.hypot(i + 0.5 - ss / 2, j + 0.5 - ss / 2)]);
  order.sort((a, b) => a[2] - b[2]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    cnt.clear();
    let covered = 0;
    for (const [i, j] of order) {
      const o = (y * ss + j) * SW + x * ss + i, id = stri[o];
      if (id < 0) continue;
      covered++;
      const d = drawables[tD[id]], pid = partBase[tD[id]] + (d.part ? d.part[tT[id]] : 0);
      const c = cnt.get(pid);
      if (c) { c.n++; if (sdep[o] < c.z) c.z = sdep[o]; } else cnt.set(pid, { n: 1, z: sdep[o], o });
    }
    if (!covered) continue;
    let win = -1, best = null;
    for (const [pid, c] of cnt) if (!best || c.n > best.n || (c.n === best.n && c.z < best.z)) { best = c; win = pid; }
    if (covered < half) {
      // under half covered: only a thin part keeps the pixel
      let tw = -1, tb = null;
      for (const [pid, c] of cnt) if (parts[pid].thin && (!tb || c.z < tb.z)) { tb = c; tw = pid; }
      if (tw < 0) continue;
      win = tw; best = tb;
    }
    write(G, y * W + x, R, best.o, win);
  }
  return G;
}

function write(G, p, R, o, pid) {
  const { stri, sb0, sb1, sdep, tD, tT, tB, drawables } = R;
  const id = stri[o], d = drawables[tD[id]], t = tT[id];
  const b = srcBary(tB, id, sb0[o], sb1[o]);
  const i0 = d.idx[t * 3] * 3, i1 = d.idx[t * 3 + 1] * 3, i2 = d.idx[t * 3 + 2] * 3;
  let nx = b[0] * d.nrm[i0] + b[1] * d.nrm[i1] + b[2] * d.nrm[i2], ny = b[0] * d.nrm[i0 + 1] + b[1] * d.nrm[i1 + 1] + b[2] * d.nrm[i2 + 1], nz = b[0] * d.nrm[i0 + 2] + b[1] * d.nrm[i1 + 2] + b[2] * d.nrm[i2 + 2];
  const l = Math.hypot(nx, ny, nz) || 1;
  G.nrm[p * 3] = nx / l; G.nrm[p * 3 + 1] = ny / l; G.nrm[p * 3 + 2] = nz / l;
  for (let k = 0; k < 3; k++) G.rest[p * 3 + k] = b[0] * d.rest[i0 + k] + b[1] * d.rest[i1 + k] + b[2] * d.rest[i2 + k];
  if (d.rn) {
    let ax = b[0] * d.rn[i0] + b[1] * d.rn[i1] + b[2] * d.rn[i2], ay = b[0] * d.rn[i0 + 1] + b[1] * d.rn[i1 + 1] + b[2] * d.rn[i2 + 1], az = b[0] * d.rn[i0 + 2] + b[1] * d.rn[i1 + 2] + b[2] * d.rn[i2 + 2];
    const la = Math.hypot(ax, ay, az) || 1; G.rn[p * 3] = ax / la; G.rn[p * 3 + 1] = ay / la; G.rn[p * 3 + 2] = az / la;
  }
  G.depth[p] = sdep[o];
  G.cls[p] = d.cls; G.part[p] = pid; G.flat[p] = d.flat ? d.flat[t] : 0; G.seg[p] = d.seg ? d.seg[t] : 0;
  if (d.tex && d.tex.width * d.tex.height > 1) {
    const [u, v] = uvAt(d, t, tB, id, sb0[o], sb1[o]), T = d.tex;
    let tx = Math.floor(u * T.width) % T.width, ty = Math.floor(v * T.height) % T.height;
    if (tx < 0) tx += T.width; if (ty < 0) ty += T.height;
    const q = (ty * T.width + tx) * 4;
    G.mat[p] = (d.decalMat || mat3OfRGB)(T.data[q], T.data[q + 1], T.data[q + 2]);
  } else G.mat[p] = d.mat[t];
}

/** Per pixel the nearer of two G-buffers (same size). Returns a new G plus `src` (0 = a, 1 = b, 255 empty). */
export function mergeG(A, B) {
  const N = A.W * A.H, G = { W: A.W, H: A.H, cam: A.cam, ss: A.ss, parts: A.parts.concat(B.parts) };
  const off = A.parts.length;
  G.depth = new Float32Array(N); G.mat = new Int16Array(N); G.nrm = new Float32Array(N * 3); G.rest = new Float32Array(N * 3); G.rn = new Float32Array(N * 3);
  G.cls = new Uint8Array(N); G.seg = new Uint8Array(N); G.part = new Int32Array(N); G.flat = new Uint8Array(N); G.src = new Uint8Array(N).fill(255);
  for (let p = 0; p < N; p++) {
    const useB = B.depth[p] < A.depth[p], S = useB ? B : A;
    G.depth[p] = S.depth[p]; G.mat[p] = S.mat[p]; G.cls[p] = S.cls[p]; G.seg[p] = S.seg[p]; G.flat[p] = S.flat[p];
    G.part[p] = S.part[p] < 0 ? -1 : S.part[p] + (useB ? off : 0);
    for (let k = 0; k < 3; k++) { G.nrm[p * 3 + k] = S.nrm[p * 3 + k]; G.rest[p * 3 + k] = S.rest[p * 3 + k]; G.rn[p * 3 + k] = S.rn[p * 3 + k]; }
    if (S.mat[p] >= 0) G.src[p] = useB ? 1 : 0;
  }
  return G;
}

/**
 * Perspective-correct textured quad (4 eye-space corners, uv (0,0) (1,0) (1,1) (0,1)), nearest
 * texel, written into `out` (RGBA, W x H) only where the card is nearer than G.depth and the texel
 * alpha >= 128. Returns the number of pixels written.
 */
export function rasterCard(G, cam, quad, sprite, out) {
  const { W, H } = G, near = cam.near;
  const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
  let written = 0;
  for (const tri of [[0, 1, 2], [0, 2, 3]]) {
    let P = tri.map((k) => ({ p: quad[k], b: [UV[k][0], UV[k][1], 0] }));
    if (P.some((v) => v.p[2] > -near)) P = clipNear(P, near);
    if (P.length < 3) continue;
    const sx = [], sy = [], iz = [];
    for (const v of P) { const z = -v.p[2]; iz.push(1 / z); sx.push(cam.cx + (cam.f * v.p[0]) / z); sy.push(cam.cy - (cam.f * v.p[1]) / z); }
    for (let k = 1; k < P.length - 1; k++) {
      const a = 0, b = k, c = k + 1;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (Math.abs(area) < 1e-9) continue; // cards are two-sided
      const inv = 1 / area;
      const bx0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), bx1 = Math.min(W - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const by0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), by1 = Math.min(H - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      for (let py = by0; py <= by1; py++) for (let px = bx0; px <= bx1; px++) {
        const qx = px + 0.5, qy = py + 0.5;
        const l0 = ((sx[c] - sx[b]) * (qy - sy[b]) - (sy[c] - sy[b]) * (qx - sx[b])) * inv;
        const l1 = ((sx[a] - sx[c]) * (qy - sy[c]) - (sy[a] - sy[c]) * (qx - sx[c])) * inv;
        const l2 = 1 - l0 - l1;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;
        const izp = l0 * iz[a] + l1 * iz[b] + l2 * iz[c], z = 1 / izp, o = py * W + px;
        if (z >= G.depth[o]) continue;
        const u = (l0 * P[a].b[0] * iz[a] + l1 * P[b].b[0] * iz[b] + l2 * P[c].b[0] * iz[c]) / izp;
        const v = (l0 * P[a].b[1] * iz[a] + l1 * P[b].b[1] * iz[b] + l2 * P[c].b[1] * iz[c]) / izp;
        const tx = Math.min(sprite.width - 1, Math.max(0, Math.floor(u * sprite.width))), ty = Math.min(sprite.height - 1, Math.max(0, Math.floor(v * sprite.height)));
        const s = (ty * sprite.width + tx) * 4;
        if (sprite.data[s + 3] < 128) continue;
        out[o * 4] = sprite.data[s]; out[o * 4 + 1] = sprite.data[s + 1]; out[o * 4 + 2] = sprite.data[s + 2]; out[o * 4 + 3] = 255;
        written++;
      }
    }
  }
  return written;
}

// ---------- rig -> drawables ----------
const STATIC = new WeakMap();
/** Static per-node data of a rig (materials, parts, flat flags, rest), cached per rig info. */
function nodeStatic(info) {
  let S = STATIC.get(info);
  if (S) return S;
  S = new Map();
  info.nodes.forEach((n, ni) => {
    const list = [];
    for (const g of n.mesh.groups?.values?.() || []) {
      if (!g.idx.length || g.overlay) continue;
      const nv = g.pos.length / 3, nt = g.idx.length / 3;
      const pos0 = Float32Array.from(g.pos), nrm0 = Float32Array.from(g.nrm), idx = Uint32Array.from(g.idx);
      const rest = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) { rest[i * 3] = pos0[i * 3]; rest[i * 3 + 1] = pos0[i * 3 + 1] + 1000 * ni; rest[i * 3 + 2] = pos0[i * 3 + 2]; }
      const one = g.tex.width * g.tex.height === 1;
      const m0 = one ? mat3OfRGB(g.tex.data[0], g.tex.data[1], g.tex.data[2]) : -1;
      const mat = new Int16Array(nt).fill(m0), flat = new Uint8Array(nt);
      for (let t = 0; t < nt; t++) flat[t] = triFlat(pos0, nrm0, idx, t) ? 1 : 0;
      const { part, parts } = components(pos0, idx, nv, nt);
      list.push({ pos0, nrm0, idx, rest, mat, flat, part, parts, tex: one ? null : g.tex, uv: one ? null : Float32Array.from(g.uv), node: n.name });
    }
    S.set(n.name, list);
  });
  STATIC.set(info, S);
  return S;
}
function triFlat(P, Nn, idx, t) {
  const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  for (const v of [a, b, c]) if (Math.abs(nx * Nn[v] + ny * Nn[v + 1] + nz * Nn[v + 2]) < 0.995) return false;
  return true;
}
/** Parts = connected components of triangles welded by vertex position (0.001 cm); minor thickness from the oriented-ish box. */
function components(P, idx, nv, nt) {
  const key = new Map(), weld = new Int32Array(nv);
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(P[i * 3] * 1000)},${Math.round(P[i * 3 + 1] * 1000)},${Math.round(P[i * 3 + 2] * 1000)}`;
    let w = key.get(k); if (w === undefined) { w = key.size; key.set(k, w); } weld[i] = w;
  }
  const par = new Int32Array(key.size).map((_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < nt; t++) { const a = find(weld[idx[t * 3]]), b = find(weld[idx[t * 3 + 1]]), c = find(weld[idx[t * 3 + 2]]); par[b] = a; par[find(c)] = a; }
  const ids = new Map(), part = new Uint16Array(nt), bb = [];
  for (let t = 0; t < nt; t++) {
    const r = find(weld[idx[t * 3]]);
    let id = ids.get(r); if (id === undefined) { id = ids.size; ids.set(r, id); bb.push([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity, []]); }
    part[t] = id;
    for (let k = 0; k < 3; k++) { const v = idx[t * 3 + k] * 3; for (let j = 0; j < 3; j++) { bb[id][j] = Math.min(bb[id][j], P[v + j]); bb[id][j + 3] = Math.max(bb[id][j + 3], P[v + j]); } }
  }
  const parts = bb.map((b) => { const e = [b[3] - b[0], b[4] - b[1], b[5] - b[2]], m = Math.min(...e); return { minor: m, thin: m < 0.45, axis: e.indexOf(Math.max(...e)) }; });
  return { part, parts };
}

/**
 * Gun rig -> drawables in eye space. eyeM: 3x4 gun -> eye. pose: Map of node offsets (posedWorld).
 * opts: {hide:[nodes], only:[nodes], cls: (nodeName) -> class id (default 3; 'mag' -> 4)}.
 */
export function drawableOfNodes(info, eyeM, pose = new Map(), opts = {}) {
  const S = nodeStatic(info);
  const { world } = posedWorld(info, pose, { pre: eyeM, mesh: false });
  const hide = opts.hide ? new Set(opts.hide) : null, only = opts.only ? new Set(opts.only) : null;
  const under = (name, set) => { for (let n = info.byName.get(name); n; n = n.parent === null ? null : info.byName.get(n.parent)) if (set.has(n.name)) return true; return false; };
  const out = [];
  for (const n of info.nodes) {
    if (hide && under(n.name, hide)) continue;
    if (only && !under(n.name, only)) continue;
    const M = world.get(n.name);
    for (const s of S.get(n.name)) {
      const nv = s.pos0.length / 3, pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) {
        const x = s.pos0[i * 3], y = s.pos0[i * 3 + 1], z = s.pos0[i * 3 + 2];
        pos[i * 3] = M[0] * x + M[1] * y + M[2] * z + M[3]; pos[i * 3 + 1] = M[4] * x + M[5] * y + M[6] * z + M[7]; pos[i * 3 + 2] = M[8] * x + M[9] * y + M[10] * z + M[11];
        const a = s.nrm0[i * 3], b = s.nrm0[i * 3 + 1], c = s.nrm0[i * 3 + 2];
        nrm[i * 3] = M[0] * a + M[1] * b + M[2] * c; nrm[i * 3 + 1] = M[4] * a + M[5] * b + M[6] * c; nrm[i * 3 + 2] = M[8] * a + M[9] * b + M[10] * c;
      }
      const cls = opts.cls ? opts.cls(n.name) : n.name === 'mag' ? 4 : 3;
      out.push({ pos, nrm, rn: s.nrm0, rest: s.rest, idx: s.idx, mat: s.mat, part: s.part, parts: s.parts, flat: s.flat, cls, tex: s.tex, uv: s.uv, node: n.name });
    }
  }
  return out;
}

/** 3x4 from rotation rows R (3x3) and translation P. */
export const m34 = (R, P) => [R[0][0], R[0][1], R[0][2], P[0], R[1][0], R[1][1], R[1][2], P[1], R[2][0], R[2][1], R[2][2], P[2]];
