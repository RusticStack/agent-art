// compare extensions (V3d): inner-edge agreement (edge maps), a more robust photo fit, and a PERSPECTIVE mode that
// fits a camera (yaw, pitch, roll, field of view, distance, image offset) so the model's perspective silhouette
// overlays a perspective reference photo. Software raster only (no renderer).
import { VIEW_AXES, viewPaths, loopPoints } from './bpread.js';
import { regions, imageMask } from './compare.js';

const D2R = Math.PI / 180;
const r3 = (x) => +x.toFixed(3);

/** Model triangles in metres (part coordinates minus shift): Float64Array, 9 numbers per triangle. */
export function meshTris3(mesh, k, shift = [0, 0, 0]) {
  let n = 0;
  for (const g of mesh.groups.values()) if (!g.overlay) n += g.idx.length / 3;
  const T = new Float64Array(n * 9);
  let o = 0;
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (let i = 0; i < g.idx.length; i++) { const v = g.idx[i] * 3; for (let c = 0; c < 3; c++) T[o++] = (g.pos[v + c] - shift[c]) / k; }
  }
  return T;
}
/** Feature edges: welded edges whose faces meet sharper than angle (deg), and open edges. -> Float64Array, 6 per segment */
export function featureSegs(T, angle = 30) {
  const nt = T.length / 9, key = new Map(), P = [];
  const id = (o) => { const s = `${Math.round(T[o] * 1e4)},${Math.round(T[o + 1] * 1e4)},${Math.round(T[o + 2] * 1e4)}`; let i = key.get(s); if (i === undefined) { i = P.length; P.push([T[o], T[o + 1], T[o + 2]]); key.set(s, i); } return i; };
  const N = [], E = new Map();
  for (let t = 0; t < nt; t++) {
    const a = id(t * 9), b = id(t * 9 + 3), c = id(t * 9 + 6);
    const u = [0, 1, 2].map((q) => P[b][q] - P[a][q]), w = [0, 1, 2].map((q) => P[c][q] - P[a][q]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
    N.push(n.map((x) => x / l));
    for (const [x, y] of [[a, b], [b, c], [c, a]]) { if (x === y) continue; const s = x < y ? `${x}_${y}` : `${y}_${x}`; const L = E.get(s); if (L) L.push(t); else E.set(s, [t]); }
  }
  const cs = Math.cos(angle * D2R), out = [];
  for (const [s, L] of E) {
    let feat = L.length !== 2;
    if (!feat) { const a = N[L[0]], b = N[L[1]]; feat = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < cs; }
    if (!feat) continue;
    const [x, y] = s.split('_').map(Number);
    out.push(...P[x], ...P[y]);
  }
  return Float64Array.from(out);
}

/** Depth raster of projected triangles (x, y px; z = distance from the viewer). -> {mask, z} */
function rasterZ(T, project, W, H, ids = null) {
  const mask = new Uint8Array(W * H), z = new Float32Array(W * H).fill(Infinity);
  const nt = T.length / 9;
  for (let t = 0; t < nt; t++) {
    const p = [project(T, t * 9), project(T, t * 9 + 3), project(T, t * 9 + 6)];
    if (p.some((q) => !q)) continue;
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(d) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d;
      const w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const q = y * W + x, zz = w0 * p[0][2] + w1 * p[1][2] + w2 * p[2][2];
      mask[q] = 1;
      if (zz < z[q]) { z[q] = zz; if (ids) ids[q] = t; }
    }
  }
  return { mask, z };
}
/** Visible feature edges as a mask: segment samples not hidden behind the depth raster (tolerance tol, depth units). */
function edgeMask(S, project, W, H, z, tol) {
  const M = new Uint8Array(W * H), ns = S.length / 6, tmp = new Float64Array(3);
  for (let s = 0; s < ns; s++) {
    const a = project(S, s * 6), b = project(S, s * 6 + 3);
    if (!a || !b) continue;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      for (let c = 0; c < 3; c++) tmp[c] = S[s * 6 + c] + (S[s * 6 + 3 + c] - S[s * 6 + c]) * t;
      const q = project(tmp, 0);
      if (!q) continue;
      const x = Math.floor(q[0]), y = Math.floor(q[1]);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      let vis = false;
      for (let dy = -1; dy <= 1 && !vis; dy++) for (let dx = -1; dx <= 1 && !vis; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && q[2] <= z[yy * W + xx] + tol) vis = true; }
      if (vis) M[y * W + x] = 1;
    }
  }
  return M;
}
export function dilate(M, W, H, r) {
  let A = M;
  for (let k = 0; k < r; k++) {
    const B = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (A[q] || (x > 0 && A[q - 1]) || (x < W - 1 && A[q + 1]) || (y > 0 && A[q - W]) || (y < H - 1 && A[q + W])) B[q] = 1; }
    A = B;
  }
  return A;
}
/** Pixels of a mask next to a pixel outside it (its outline). */
function outline(M, W, H) {
  const O = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (M[q] && (x === 0 || y === 0 || x === W - 1 || y === H - 1 || !M[q - 1] || !M[q + 1] || !M[q - W] || !M[q + W])) O[q] = 1; }
  return O;
}
/** Agreement of two edge maps within r px: precision (model edges near a reference edge), recall, F1. */
export function edgeAgreement(A, B, W, H, r = 2) {
  const dA = dilate(A, W, H, r), dB = dilate(B, W, H, r);
  let a = 0, b = 0, ab = 0, ba = 0;
  for (let q = 0; q < W * H; q++) { if (A[q]) { a++; if (dB[q]) ab++; } if (B[q]) { b++; if (dA[q]) ba++; } }
  const precision = a ? ab / a : 0, recall = b ? ba / b : 0, f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { f1: r3(f1), precision: r3(precision), recall: r3(recall), model_px: a, ref_px: b };
}
/** Strong edges of an image region (Sobel on luma, box-sampled to W x H; at least the 80th percentile inside the object). */
export function imageEdges(img, W, H, region) {
  const L = new Float32Array(W * H), sx = img.width / W, sy = img.height / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let yy = Math.floor(y * sy); yy < Math.max(Math.floor(y * sy) + 1, Math.floor((y + 1) * sy)); yy++) for (let xx = Math.floor(x * sx); xx < Math.max(Math.floor(x * sx) + 1, Math.floor((x + 1) * sx)); xx++) {
      const o = (Math.min(img.height - 1, yy) * img.width + Math.min(img.width - 1, xx)) * 4;
      s += 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2]; n++;
    }
    L[y * W + x] = s / n;
  }
  const G = new Float32Array(W * H), vals = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const q = y * W + x, l = (dx, dy) => L[q + dy * W + dx];
    const gx = l(1, -1) + 2 * l(1, 0) + l(1, 1) - l(-1, -1) - 2 * l(-1, 0) - l(-1, 1);
    const gy = l(-1, 1) + 2 * l(0, 1) + l(1, 1) - l(-1, -1) - 2 * l(0, -1) - l(1, -1);
    G[q] = Math.hypot(gx, gy) / 4;
    if (!region || region[q]) vals.push(G[q]);
  }
  vals.sort((a, b) => a - b);
  const th = Math.max(18, vals.length ? vals[Math.floor(vals.length * 0.8)] : 0);
  const E = new Uint8Array(W * H);
  for (let q = 0; q < W * H; q++) if (G[q] >= th && (!region || region[q])) E[q] = 1;
  return E;
}
/** Every path outline of a blueprint view (all ops: the drawn lines) as a W x H mask. */
export function blueprintEdges(bp, view, W, H, u0, v0, s) {
  const M = new Uint8Array(W * H);
  const put = (u, v) => { const x = Math.floor((u - u0) / s), y = Math.floor(H - (v - v0) / s); if (x >= 0 && y >= 0 && x < W && y < H) M[y * W + x] = 1; };
  for (const p of viewPaths(bp, view)) {
    if (!p || !p.pts) continue;
    let loops;
    try { loops = [loopPoints(p.pts, p.id, 2), ...(Array.isArray(p.holes) ? p.holes.map((h) => loopPoints(h)) : [])]; } catch { continue; }
    for (const L of loops) {
      const open = p.op === 'groove' && p.open === true;
      for (let i = 0; i < (open ? L.length - 1 : L.length); i++) {
        const a = L[i], b = L[(i + 1) % L.length], n = Math.max(1, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) / s) * 1.5));
        for (let q = 0; q <= n; q++) put(a[0] + ((b[0] - a[0]) * q) / n, a[1] + ((b[1] - a[1]) * q) / n);
      }
    }
  }
  return M;
}
/** Inner edges only: drop everything within band px of either silhouette's outline (the IoU already covers those). */
function innerOnly(E, silA, silB, W, H, band = 2) {
  const out = dilate(outline(silA, W, H), W, H, band), outB = silB ? dilate(outline(silB, W, H), W, H, band) : null;
  const R = new Uint8Array(W * H);
  for (let q = 0; q < W * H; q++) if (E[q] && !out[q] && !(outB && outB[q])) R[q] = 1;
  return R;
}

/**
 * Inner-edge agreement in an orthographic view. frame: {W, H, u0, v0, s, flip, cu} (the compare grid), A / B the
 * model / reference silhouettes on it; ref: {bp} | {image}. -> {f1, precision, recall, model_px, ref_px, hint} | null
 */
export function orthoEdgeScore(view, T, S, frame, A, B, ref) {
  const { W, H, u0, v0, s, flip, cu } = frame, ax = VIEW_AXES[view];
  // toward the viewer: right x up (smaller depth = nearer)
  const eu = [0, 0, 0], ev = [0, 0, 0]; eu[ax.u] = 1; ev[ax.v] = 1;
  const tw = [eu[1] * ev[2] - eu[2] * ev[1], eu[2] * ev[0] - eu[0] * ev[2], eu[0] * ev[1] - eu[1] * ev[0]];
  const project = (X, o) => { let u = X[o + ax.u]; if (flip) u = 2 * cu - u; return [(u - u0) / s, H - (X[o + ax.v] - v0) / s, -(X[o] * tw[0] + X[o + 1] * tw[1] + X[o + 2] * tw[2])]; };
  const { z } = rasterZ(T, project, W, H);
  const ME = innerOnly(edgeMask(S, project, W, H, z, s * 1.5), A, B, W, H);
  const RE = innerOnly(ref.bp ? blueprintEdges(ref.bp, view, W, H, u0, v0, s) : imageEdges(ref.image, W, H, B), A, B, W, H);
  return { ...edgeAgreement(ME, RE, W, H, 2), ME, RE };
}
export function edgeHint(e) {
  if (!e || (!e.model_px && !e.ref_px)) return 'no inner edges on either side';
  if (!e.ref_px) return 'the reference has no inner lines (a plain silhouette): only the IoU counts';
  if (!e.model_px) return 'the model has no visible inner creases: add the plates, recesses and grooves the reference shows';
  if (e.recall < 0.5) return 'many drawn / photographed inner lines have no model edge: add the plates, recesses and grooves there';
  if (e.precision < 0.5) return 'many model creases are not in the reference: soften or remove them';
  return 'the inner lines mostly agree';
}
/** Keep the main shape of a photo mask: components of at least 5 % of the largest; holes under 0.5 % of it filled. */
export function cleanMask(M, W, H) {
  const rg = regionsOf(M, W, H);
  if (!rg.length) return M;
  const big = rg[0].n, out = new Uint8Array(W * H);
  for (const r of rg) if (r.n >= big * 0.05) for (const q of r.px) out[q] = 1;
  const inv = new Uint8Array(W * H);
  for (let q = 0; q < W * H; q++) inv[q] = out[q] ? 0 : 1;
  for (const r of regionsOf(inv, W, H)) {
    const touches = r.px.some((q) => { const x = q % W, y = (q / W) | 0; return x === 0 || y === 0 || x === W - 1 || y === H - 1; });
    if (!touches && r.n < big * 0.005) for (const q of r.px) out[q] = 1;
  }
  return out;
}
function regionsOf(M, W, H) {
  const seen = new Uint8Array(W * H), out = [];
  for (let i = 0; i < W * H; i++) {
    if (!M[i] || seen[i]) continue;
    const px = [], st = [i]; seen[i] = 1;
    while (st.length) { const j = st.pop(); px.push(j); const x = j % W, y = (j / W) | 0; for (const q of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, y > 0 ? j - W : -1, y < H - 1 ? j + W : -1]) if (q >= 0 && M[q] && !seen[q]) { seen[q] = 1; st.push(q); } }
    out.push({ n: px.length, px });
  }
  return out.sort((a, b) => b.n - a.n);
}
const iouOf = (A, B) => { let i = 0, u = 0; for (let q = 0; q < A.length; q++) { if (A[q] && B[q]) i++; if (A[q] || B[q]) u++; } return u ? i / u : 0; };
/** Coordinate search: improve x (array) for score(x) with the given steps, halving them; -> {x, score}. */
export function climb(score, x0, steps, rounds = 5) {
  let x = x0.slice(), best = score(x), st = steps.slice();
  for (let r = 0; r < rounds; r++) {
    let moved = true;
    while (moved) {
      moved = false;
      for (let i = 0; i < x.length; i++) for (const sg of [1, -1]) {
        if (!st[i]) continue;
        const y = x.slice(); y[i] += sg * st[i];
        const v = score(y);
        if (v > best + 1e-6) { best = v; x = y; moved = true; }
      }
    }
    st = st.map((v) => v / 2);
  }
  return { x, score: best };
}

// ---------- perspective camera fit ----------
function basis(yaw, pitch, roll) {
  const yr = yaw * D2R, pr = pitch * D2R;
  const zc = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  const up = Math.abs(zc[1]) > 0.999 ? [-Math.sin(yr), 0, -Math.cos(yr)] : [0, 1, 0];
  let xc = [up[1] * zc[2] - up[2] * zc[1], up[2] * zc[0] - up[0] * zc[2], up[0] * zc[1] - up[1] * zc[0]];
  const l = Math.hypot(...xc); xc = xc.map((v) => v / l);
  let yc = [zc[1] * xc[2] - zc[2] * xc[1], zc[2] * xc[0] - zc[0] * xc[2], zc[0] * xc[1] - zc[1] * xc[0]];
  if (roll) { const c = Math.cos(roll * D2R), s = Math.sin(roll * D2R); [xc, yc] = [xc.map((v, i) => c * v + s * yc[i]), yc.map((v, i) => -s * xc[i] + c * v)]; }
  return [xc, yc, zc];
}
/** Projector of a camera {yaw, pitch, roll, fov, dist, ox, oy} looking at centre c onto a W x H image. */
function perspProject(cam, c, W, H) {
  const [xc, yc, zc] = basis(cam.yaw, cam.pitch, cam.roll);
  const eye = [c[0] + zc[0] * cam.dist, c[1] + zc[1] * cam.dist, c[2] + zc[2] * cam.dist];
  const f = H / 2 / Math.tan((cam.fov / 2) * D2R);
  return (X, o) => {
    const q0 = X[o] - eye[0], q1 = X[o + 1] - eye[1], q2 = X[o + 2] - eye[2];
    const d = -(q0 * zc[0] + q1 * zc[1] + q2 * zc[2]);
    if (d < 1e-3) return null;
    return [W / 2 + cam.ox * W + (f * (q0 * xc[0] + q1 * xc[1] + q2 * xc[2])) / d, H / 2 - cam.oy * H - (f * (q0 * yc[0] + q1 * yc[1] + q2 * yc[2])) / d, d];
  };
}
/** The model's perspective silhouette as an RGBA image (light shape on a dark backdrop): tests and quick references. */
export function silhouetteImage(T, cam, W, H) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < T.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], T[i + c]); mx[c] = Math.max(mx[c], T[i + c]); }
  const c = mn.map((v, i) => (v + mx[i]) / 2), M = rasterZ(T, perspProject({ roll: 0, ox: 0, oy: 0, ...cam }, c, W, H), W, H).mask;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) data.set(M[q] ? [210, 214, 220, 255] : [20, 22, 26, 255], q * 4);
  return { width: W, height: H, data };
}
/** T2 (D7 tests and quick references): the model's perspective render with flat Lambert shading per triangle (inner edges show). */
export function shadedImage(T, cam, W, H, light = [0.4, 0.8, 0.45]) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < T.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], T[i + c]); mx[c] = Math.max(mx[c], T[i + c]); }
  const c = mn.map((v, i) => (v + mx[i]) / 2), ids = new Int32Array(W * H).fill(-1);
  const M = rasterZ(T, perspProject({ roll: 0, ox: 0, oy: 0, ...cam }, c, W, H), W, H, ids).mask;
  const ll = Math.hypot(...light), data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) {
    if (!M[q] || ids[q] < 0) { data.set([20, 22, 26, 255], q * 4); continue; }
    const o = ids[q] * 9, u = [T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], v = [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], nl = Math.hypot(...n) || 1;
    const k = 70 + 170 * Math.abs((n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / (nl * ll));
    data.set([k, k * 1.02, k * 1.05, 255], q * 4);
  }
  return { width: W, height: H, data };
}
function downMask(img, W, H, keep = null) {
  const full = keep && keep.mask ? keep.mask : cleanMask(imageMask(img), img.width, img.height), M = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) M[y * W + x] = full[Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / H)) * img.width + Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / W))];
  // FM1: roi [x0, y0, x1, y1] (fractions of the image): what lies outside is not the object (a floor, a backdrop)
  if (keep && keep.roi) { const [a, b, cc, d] = keep.roi; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x + 0.5) / W < a || (x + 0.5) / W > cc || (y + 0.5) / H < b || (y + 0.5) / H > d) M[y * W + x] = 0; }
  return M;
}
function boxOf(M, W, H) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (M[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}
/**
 * Fit a perspective camera to a photo. T = meshTris3, S = featureSegs. opts: {fov?, yaw?, pitch?, size?}.
 * -> {camera, iou, edges, regions, img (overlay RGBA), ms}
 */
export function perspectiveFit(T, S, img, opts = {}) {
  const t0 = performance.now();
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < T.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], T[i + c]); mx[c] = Math.max(mx[c], T[i + c]); }
  const c = mn.map((v, i) => (v + mx[i]) / 2), R = Math.max(1e-3, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2);
  // a few hundred vertices for the box (fast scale / offset per candidate)
  const V = []; const stepV = Math.max(1, Math.floor(T.length / 3 / 600));
  for (let i = 0; i < T.length / 3; i += stepV) V.push(T[i * 3], T[i * 3 + 1], T[i * 3 + 2]);
  const VA = Float64Array.from(V);
  const at = (size) => { const k = size / Math.max(img.width, img.height); return [Math.max(16, Math.round(img.width * k)), Math.max(16, Math.round(img.height * k))]; };
  const keep = opts.roi || opts.mask ? { roi: opts.roi, mask: opts.mask } : null;
  const [W0, H0] = at(128), B0 = downMask(img, W0, H0, keep), ib0 = boxOf(B0, W0, H0);
  if (!ib0) return { skipped: 'the image has no shape that differs from its border colour' };
  // place the model's projected box on the image's box: distance from the size, offset from the centres
  const place = (cam, W, H, ib) => {
    for (let it = 0; it < 2; it++) {
      const pr = perspProject(cam, c, W, H);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < VA.length; i += 3) { const p = pr(VA, i); if (!p) continue; x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
      if (!(x1 > x0)) return cam;
      const sc = Math.sqrt(((ib[2] - ib[0]) * (ib[3] - ib[1])) / ((x1 - x0) * (y1 - y0)));
      cam = { ...cam, dist: Math.max(R * 1.05, cam.dist / sc) };
      if (it === 1 || Math.abs(sc - 1) < 0.01) {
        const pr2 = perspProject(cam, c, W, H);
        x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
        for (let i = 0; i < VA.length; i += 3) { const p = pr2(VA, i); if (!p) continue; x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
        cam = { ...cam, ox: cam.ox + ((ib[0] + ib[2]) / 2 - (x0 + x1) / 2) / W, oy: cam.oy - ((ib[1] + ib[3]) / 2 - (y0 + y1) / 2) / H };
        break;
      }
    }
    return cam;
  };
  const score = (cam, W, H, B) => iouOf(rasterZ(T, perspProject(cam, c, W, H), W, H).mask, B);
  const fovs = Number.isFinite(Number(opts.fov)) ? [Number(opts.fov)] : [25, 45];
  const yaws = Number.isFinite(Number(opts.yaw)) ? [Number(opts.yaw)] : Array.from({ length: 24 }, (_, i) => i * 15);
  const pitches = Number.isFinite(Number(opts.pitch)) ? [Number(opts.pitch)] : [-30, -15, 0, 15, 30, 45, 60];
  const cands = [];
  for (const fov of fovs) for (const yaw of yaws) for (const pitch of pitches) {
    const cam = place({ yaw, pitch, roll: 0, fov, dist: R / Math.sin((fov / 2) * D2R), ox: 0, oy: 0 }, W0, H0, ib0);
    cands.push({ cam, iou: score(cam, W0, H0, B0) });
  }
  cands.sort((a, b) => b.iou - a.iou);
  // refine the best few at a finer grid: yaw, pitch, roll, fov, distance, offset
  const [W1, H1] = at(Math.max(160, Math.min(640, Number(opts.size ?? 320)))), B1 = downMask(img, W1, H1, keep);
  let best = null;
  // T2 (D7): the mirror twins of the two best (yaw -> -yaw, 180 - yaw, 180 + yaw) are refined too: a symmetric model has
  // near-equal silhouettes there, and the inner edges (not the silhouette) tell them apart
  const ew = Number.isFinite(Number(opts.edge_weight)) ? Math.max(0, Number(opts.edge_weight)) : 0.35;
  const seeds = cands.slice(0, 4);
  if (ew > 0 && !Number.isFinite(Number(opts.yaw))) for (const cd of cands.slice(0, 1)) for (const [y, p] of [[-cd.cam.yaw, cd.cam.pitch], [180 - cd.cam.yaw, -cd.cam.pitch], [180 - cd.cam.yaw, cd.cam.pitch]]) {
    const cam = place({ ...cd.cam, yaw: ((y % 360) + 360) % 360, pitch: p }, W0, H0, ib0);
    if (!seeds.some((q) => Math.abs(q.cam.yaw - cam.yaw) < 1 && Math.abs(q.cam.pitch - cam.pitch) < 1)) seeds.push({ cam, iou: score(cam, W0, H0, B0) });
  }
  const RE1 = ew > 0 ? imageEdges(img, W1, H1, B1) : null, refined = [];
  for (const cd of seeds) {
    // FM1: hints are bounds (yaw / pitch / fov +- hint_tol, default 8 deg), not just starting points
    const tol = Number(opts.hint_tol ?? 8), bnd = (v, h) => (Number.isFinite(Number(h)) ? Math.max(Number(h) - tol, Math.min(Number(h) + tol, v)) : v);
    const toCam = (x) => ({ yaw: bnd(x[0], opts.yaw), pitch: bnd(x[1], opts.pitch), roll: x[2], fov: Math.max(5, Math.min(100, bnd(x[3], opts.fov))), dist: Math.max(R * 1.05, x[4]), ox: x[5], oy: x[6] });
    const x0 = [cd.cam.yaw, cd.cam.pitch, 0, cd.cam.fov, cd.cam.dist, cd.cam.ox, cd.cam.oy];
    const r = climb((x) => score(toCam(x), W1, H1, B1), x0, [6, 6, 3, Number.isFinite(Number(opts.fov)) ? 0 : 8, cd.cam.dist * 0.08, 0.02, 0.02], 4);
    refined.push({ cam: toCam(r.x), score: r.score });
  }
  for (const r of refined) {
    r.total = r.score;
    if (!RE1) continue;
    const prr = perspProject(r.cam, c, W1, H1), rz = rasterZ(T, prr, W1, H1);
    const f1 = edgeAgreement(innerOnly(edgeMask(S, prr, W1, H1, rz.z, R * 0.01), rz.mask, B1, W1, H1), innerOnly(RE1, rz.mask, B1, W1, H1), W1, H1, 2).f1;
    r.total = r.score + ew * f1;
  }
  const top = Math.max(...refined.map((r) => r.score));
  for (const r of refined) if (r.score >= top - 0.03 && (!best || r.total > best.total)) best = r;
  const cam = best.cam, pr = perspProject(cam, c, W1, H1);
  const { mask: A, z } = rasterZ(T, pr, W1, H1);
  const iou = iouOf(A, B1);
  const ME = innerOnly(edgeMask(S, pr, W1, H1, z, R * 0.01), A, B1, W1, H1), RE = innerOnly(imageEdges(img, W1, H1, B1), A, B1, W1, H1);
  const edges = edgeAgreement(ME, RE, W1, H1, 2);
  const extra = new Uint8Array(W1 * H1), miss = new Uint8Array(W1 * H1);
  let uni = 0;
  for (let q = 0; q < W1 * H1; q++) { if (A[q] || B1[q]) uni++; if (A[q] && !B1[q]) extra[q] = 1; if (B1[q] && !A[q]) miss[q] = 1; }
  const minN = Math.max(4, uni * 0.003);
  const toF = (rg, what) => ({ what, x: [r3(rg.x0 / W1), r3((rg.x1 + 1) / W1)], y: [r3(rg.y0 / H1), r3((rg.y1 + 1) / H1)], area_pct: +((100 * rg.n) / (W1 * H1)).toFixed(2) });
  const regs = [...regions(extra, W1, H1).filter((r) => r.n >= minN).map((r) => ({ ...toF(r, 'model extra here'), n: r.n })), ...regions(miss, W1, H1).filter((r) => r.n >= minN).map((r) => ({ ...toF(r, 'model missing here'), n: r.n }))].sort((a, b) => b.n - a.n).slice(0, 8).map(({ n, ...r }) => r);
  // overlay: the photo dimmed, model-only red, photo-only blue, matched inner edges white, model-only edges yellow, photo-only edges cyan.
  // X1: drawn at overlay px (default 1024 on the long side; the scores above stay at the fit grid) with each region's box outlined
  const [W2, H2] = at(Math.max(256, Math.min(2048, Number(opts.overlay ?? 1024)))), B2 = downMask(img, W2, H2, keep), pr2 = perspProject(cam, c, W2, H2);
  const R2 = rasterZ(T, pr2, W2, H2), A2 = R2.mask;
  const ME2 = innerOnly(edgeMask(S, pr2, W2, H2, R2.z, R * 0.01), A2, B2, W2, H2), RE2 = innerOnly(imageEdges(img, W2, H2, B2), A2, B2, W2, H2);
  const out = { width: W2, height: H2, data: new Uint8ClampedArray(W2 * H2 * 4) };
  const dA = dilate(ME2, W2, H2, 2), dB = dilate(RE2, W2, H2, 2);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const q = y * W2 + x, o = (Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / H2)) * img.width + Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / W2))) * 4;
    let col = [img.data[o] * 0.35, img.data[o + 1] * 0.35, img.data[o + 2] * 0.35];
    if (A2[q] && !B2[q]) col = [232, 84, 60]; else if (B2[q] && !A2[q]) col = [60, 142, 232]; else if (A2[q]) col = [col[0] + 60, col[1] + 64, col[2] + 70];
    if (ME2[q]) col = dB[q] ? [255, 255, 255] : [250, 210, 60]; else if (RE2[q] && !dA[q]) col = [60, 230, 230];
    out.data.set([col[0], col[1], col[2], 255], q * 4);
  }
  regs.forEach((rg, i) => { // the region boxes, numbered by their order in the reply (1 px outline, 2 px corner tick)
    const X0 = Math.round(rg.x[0] * W2), X1 = Math.min(W2 - 1, Math.round(rg.x[1] * W2) - 1), Y0 = Math.round(rg.y[0] * H2), Y1 = Math.min(H2 - 1, Math.round(rg.y[1] * H2) - 1), col = rg.what === 'model extra here' ? [255, 150, 120, 255] : [140, 190, 255, 255];
    for (let x = X0; x <= X1; x++) for (const y of [Y0, Y1]) out.data.set(col, (y * W2 + x) * 4);
    for (let y = Y0; y <= Y1; y++) for (const x of [X0, X1]) out.data.set(col, (y * W2 + x) * 4);
    for (let k = 0; k <= i && k < 8; k++) for (let d = 0; d < 2; d++) { const x = X0 + 2 + k * 4, y = Y0 + 2 + d; if (x <= X1 && y <= Y1) out.data.set(col, (y * W2 + x) * 4); }
  });
  const [xc, yc, zc] = basis(cam.yaw, cam.pitch, cam.roll);
  const eye = c.map((v, i) => v + zc[i] * cam.dist);
  // FM1: confidence: a clearly different pose (yaw 30+ deg away) scoring nearly as well, or an object touching the image
  // edges (a full-frame photo: no clean silhouette), make the silhouette fit unreliable
  const ydiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const alt = refined.filter((r) => ydiff(r.cam.yaw, cam.yaw) > 30).sort((a, b) => b.score - a.score)[0];
  let edge = 0, tot = 0;
  for (let q = 0; q < W1 * H1; q++) if (B1[q]) { tot++; const x = q % W1, y = Math.floor(q / W1); if (x === 0 || y === 0 || x === W1 - 1 || y === H1 - 1) edge++; }
  const touches = tot > 0 && edge > (W1 + H1) * 0.15;
  const gap = alt ? best.score - alt.score : 1;
  const confidence = touches || gap < 0.02 || iou < 0.6 ? 'low' : iou >= 0.85 && gap >= 0.05 ? 'high' : 'medium';
  const why = [touches ? 'the object touches the image edges (full frame or a floor): mark pairs or pass roi:[x0,y0,x1,y1] / mask' : null, alt && gap < 0.05 ? `yaw ${r3(alt.cam.yaw)} fits almost as well (IoU gap ${r3(gap)}): pass yaw to choose` : null, iou < 0.6 ? 'silhouettes overlap poorly' : null].filter(Boolean);
  return {
    confidence, ...(why.length ? { confidence_note: why.join('; ') } : {}),
    camera: { yaw: r3(cam.yaw), pitch: r3(cam.pitch), roll: r3(cam.roll), fov: r3(cam.fov), fov_axis: 'vertical', distance_m: r3(cam.dist), pos: eye.map(r3), look: c.map(r3), up: yc.map((v) => +v.toFixed(4)), offset: [+cam.ox.toFixed(4), +cam.oy.toFixed(4)], size: [img.width, img.height] },
    iou: +iou.toFixed(4), edges: { ...edges, hint: edgeHint(edges) }, regions: regs, img: out, grid: [W1, H1], overlay_px: [W2, H2], candidates: cands.length, ms: Math.round(performance.now() - t0),
    _right: xc,
  };
}
