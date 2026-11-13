// Y6: the subject of a real picture. Pure helpers (no engine, no files). The backdrop is MODELLED, not flood-filled by a
// tolerance: a smooth light field (a polynomial fitted to the frame's rim, refitted on what turns out to be backdrop),
// times a repeating tile when the backdrop is a regular pattern (a studded mat: the period is found by autocorrelation,
// the tile is the commonest value at each phase), or a colour palette when the rim is a scene. A pixel is backdrop when
// it sits within tau of that model and the frame's rim reaches it; a shadow is backdrop made darker with its hue kept
// that fades in softly. Hints (keep / drop / within polygons, seeds, a hand-made mask) correct it in one call. The
// reply says where the result is doubtful (boxes), never a confident wrong outline.

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---------- small tools ----------
/** In-place radix-2 FFT of n = 2^k complex values (re, im), stride / offset addressing. */
function fft1(re, im, off, stride, n, inv) {
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const a = off + i * stride, b = off + j * stride; let t = re[a]; re[a] = re[b]; re[b] = t; t = im[a]; im[a] = im[b]; im[b] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? -2 : 2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len >> 1; k++) { const a = off + (i + k) * stride, b = off + (i + k + (len >> 1)) * stride, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}
function fft2(re, im, P, Q, inv) { for (let y = 0; y < Q; y++) fft1(re, im, y * P, 1, P, inv); for (let x = 0; x < P; x++) fft1(re, im, x, P, Q, inv); }
/** Circular autocorrelation of a P x Q field (P, Q powers of two). */
function autocorr(f, P, Q) { const re = Float64Array.from(f), im = new Float64Array(P * Q); fft2(re, im, P, Q, false); for (let i = 0; i < P * Q; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; } fft2(re, im, P, Q, true); return re; }
/** Distance (px) to the nearest set pixel (two-pass chamfer 3-4). */
export function distTo(B, W, H) {
  const Dm = new Float32Array(W * H).fill(1e9);
  for (let q = 0; q < W * H; q++) if (B[q]) Dm[q] = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; let d = Dm[q]; if (x > 0) d = Math.min(d, Dm[q - 1] + 3); if (y > 0) { d = Math.min(d, Dm[q - W] + 3); if (x > 0) d = Math.min(d, Dm[q - W - 1] + 4); if (x < W - 1) d = Math.min(d, Dm[q - W + 1] + 4); } Dm[q] = d; }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const q = y * W + x; let d = Dm[q]; if (x < W - 1) d = Math.min(d, Dm[q + 1] + 3); if (y < H - 1) { d = Math.min(d, Dm[q + W] + 3); if (x > 0) d = Math.min(d, Dm[q + W - 1] + 4); if (x < W - 1) d = Math.min(d, Dm[q + W + 1] + 4); } Dm[q] = d; }
  for (let q = 0; q < W * H; q++) Dm[q] /= 3;
  return Dm;
}
/** 4-connected components -> {label (Int32Array, -1 = off), sizes}. */
export function comps(M, W, H) {
  const L = new Int32Array(W * H).fill(-1), sizes = [], st = new Int32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (!M[s] || L[s] >= 0) continue;
    const id = sizes.length; let n = 0, top = 0; st[top++] = s; L[s] = id;
    while (top) { const q = st[--top], x = q % W; n++; if (x > 0 && M[q - 1] && L[q - 1] < 0) { L[q - 1] = id; st[top++] = q - 1; } if (x < W - 1 && M[q + 1] && L[q + 1] < 0) { L[q + 1] = id; st[top++] = q + 1; } if (q >= W && M[q - W] && L[q - W] < 0) { L[q - W] = id; st[top++] = q - W; } if (q < W * (H - 1) && M[q + W] && L[q + W] < 0) { L[q + W] = id; st[top++] = q + W; } }
    sizes.push(n);
  }
  return { label: L, sizes };
}
/** A polygon [[x,y],..] filled into M (even-odd) with value v. */
export function fillPoly(M, W, H, P, v = 1) {
  if (!Array.isArray(P) || P.length < 3) throw new Error('a mask polygon needs at least 3 points [[u,v],..] in picture pixels');
  let y0 = Infinity, y1 = -Infinity; for (const p of P) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
    const yc = y + 0.5, xs = [];
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[1] <= yc) !== (b[1] <= yc)) xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(W - 1, Math.floor(xs[k + 1] - 0.5)); x++) M[y * W + x] = v;
  }
}
const polys = (v, what) => { if (v === undefined || v === null) return []; if (!Array.isArray(v) || !v.length) throw new Error(`mask.${what} must be a polygon [[u,v],[u,v],[u,v],..] or a list of polygons (picture pixels)`); return typeof v[0][0] === 'number' ? [v] : v; };
const points = (v, what) => { if (v === undefined || v === null) return []; if (!Array.isArray(v) || !v.length) throw new Error(`mask.${what} must be a point [u,v] or a list of points [[u,v],..] (picture pixels)`); return typeof v[0] === 'number' ? [v] : v; };

/** Polynomial terms x^i y^j (i + j <= deg) of normalised coordinates. */
function terms(deg) { const T = []; for (let i = 0; i <= deg; i++) for (let j = 0; i + j <= deg; j++) T.push([i, j]); return T; }
function solve(A, b, n) {
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (Math.abs(A[p * n + c]) < 1e-12) { A[c * n + c] += 1e-9; p = c; }
    if (p !== c) { for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t; } for (const v of b) { const t = v[c]; v[c] = v[p]; v[p] = t; } }
    for (let r = c + 1; r < n; r++) { const f = A[r * n + c] / A[c * n + c]; if (!f) continue; for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k]; for (const v of b) v[r] -= f * v[c]; }
  }
  for (const v of b) for (let r = n - 1; r >= 0; r--) { let s = v[r]; for (let k = r + 1; k < n; k++) s -= A[r * n + k] * v[k]; v[r] = s / A[r * n + r]; }
  return b;
}
/** A robust polynomial light field through samples [q, ..] of the picture -> evaluator filling S (3 floats per pixel). */
function fitField(D, W, H, samples, deg, S) {
  const T = terms(deg), n = T.length, m = samples.length, wgt = new Float32Array(m).fill(1), basis = new Float32Array(m * n);
  for (let s = 0; s < m; s++) { const q = samples[s], x = ((q % W) / W) * 2 - 1, y = (((q / W) | 0) / H) * 2 - 1; for (let t = 0; t < n; t++) basis[s * n + t] = x ** T[t][0] * y ** T[t][1]; }
  let C = null;
  for (let it = 0; it < 4; it++) {
    const A = new Float64Array(n * n), b = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    for (let s = 0; s < m; s++) { const w = wgt[s], o = samples[s] * 4; for (let i = 0; i < n; i++) { const bi = basis[s * n + i] * w; for (let j = i; j < n; j++) A[i * n + j] += bi * basis[s * n + j]; for (let c = 0; c < 3; c++) b[c][i] += bi * D[o + c]; } }
    for (let i = 0; i < n; i++) { for (let j = 0; j < i; j++) A[i * n + j] = A[j * n + i]; A[i * n + i] += 1e-6; }
    C = solve(A, b, n);
    const res = new Float32Array(m);
    for (let s = 0; s < m; s++) { const o = samples[s] * 4; let r = 0; for (let c = 0; c < 3; c++) { let v = 0; for (let t = 0; t < n; t++) v += C[c][t] * basis[s * n + t]; r = Math.max(r, Math.abs(D[o + c] - v)); } res[s] = r; }
    const sg = 1.48 * median(res) + 2;
    for (let s = 0; s < m; s++) wgt[s] = 1 / (1 + (res[s] / sg) ** 2);
  }
  const px = new Float64Array(deg + 1), py = new Float64Array(deg + 1);
  for (let y = 0; y < H; y++) { const yy = (y / H) * 2 - 1; for (let k = 0; k <= deg; k++) py[k] = yy ** k;
    for (let x = 0; x < W; x++) { const xx = (x / W) * 2 - 1; for (let k = 0; k <= deg; k++) px[k] = xx ** k; const o = (y * W + x) * 3; let a = 0, b2 = 0, c2 = 0; for (let t = 0; t < n; t++) { const v = px[T[t][0]] * py[T[t][1]]; a += C[0][t] * v; b2 += C[1][t] * v; c2 += C[2][t] * v; } S[o] = Math.max(1, a); S[o + 1] = Math.max(1, b2); S[o + 2] = Math.max(1, c2); } }
}
function median(a) { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[s.length >> 1]; }
function quantile(a, f) { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * f))]; }

// ---------- a repeating backdrop ----------
/**
 * The lattice of a repeating backdrop: Nl = brightness / light field - 1 per pixel, ok = pixels to trust.
 * -> {a:[x,y], b:[x,y], strength} in pixels, or null when the backdrop does not repeat.
 */
function findLattice(Nl, ok, W, H) {
  const f = Math.max(1, Math.ceil(Math.max(W, H) / 512)), w = Math.floor(W / f), h = Math.floor(H / f);
  let P = 1, Q = 1; while (P < w * 1.5) P <<= 1; while (Q < h * 1.5) Q <<= 1;
  const F = new Float64Array(P * Q), Mk = new Float64Array(P * Q); let sum = 0, cnt = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) { const q = (y * f + b) * W + x * f + a; if (ok[q]) { s += Nl[q]; n++; } } if (n * 2 >= f * f) { F[y * P + x] = s / n; Mk[y * P + x] = 1; sum += s / n; cnt++; } }
  if (cnt < 400) return null;
  // high-pass: the local mean (a box of 13 cells) is taken off, so a slow light change does not hide the pattern
  { const R = 6, I1 = new Float64Array((P + 1) * (Q + 1)), I2 = new Float64Array((P + 1) * (Q + 1));
    for (let y = 0; y < h; y++) { let a = 0, b = 0; for (let x = 0; x < w; x++) { a += F[y * P + x]; b += Mk[y * P + x]; I1[(y + 1) * (P + 1) + x + 1] = I1[y * (P + 1) + x + 1] + a; I2[(y + 1) * (P + 1) + x + 1] = I2[y * (P + 1) + x + 1] + b; } }
    const G = new Float64Array(P * Q), bx = (I, x0, y0, x1, y1) => I[y1 * (P + 1) + x1] - I[y0 * (P + 1) + x1] - I[y1 * (P + 1) + x0] + I[y0 * (P + 1) + x0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!Mk[y * P + x]) continue; const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1), n = bx(I2, x0, y0, x1, y1); G[y * P + x] = F[y * P + x] - bx(I1, x0, y0, x1, y1) / Math.max(1, n); }
    F.set(G); sum = 0; for (let i = 0; i < P * Q; i++) sum += F[i]; }
  const mean = sum / cnt; for (let i = 0; i < P * Q; i++) if (Mk[i]) F[i] -= mean;
  const AC = autocorr(F, P, Q), AM = autocorr(Mk, P, Q), z = AC[0] / AM[0];
  if (!(z > 1e-7)) return null;
  const rho = (sx, sy) => { const i = ((sy + Q) % Q) * P + ((sx + P) % P); return AM[i] < AM[0] * 0.08 ? -1 : AC[i] / AM[i] / z; };
  const mx = Math.floor(w * 0.45), my = Math.floor(h * 0.45), peaks = [];
  for (let sy = 0; sy <= my; sy++) for (let sx = -mx; sx <= mx; sx++) {
    if (sy === 0 && sx <= 0) continue; if (sx * sx + sy * sy < 9) continue;
    const v = rho(sx, sy); if (v < 0.15) continue;
    let top = true; for (let b = -2; b <= 2 && top; b++) for (let a = -2; a <= 2; a++) if ((a || b) && rho(sx + a, sy + b) > v) { top = false; break; }
    if (!top) continue;
    // a peak stands clear of the fall from the origin
    let ring = 0; for (let k = 0; k < 12; k++) ring += rho(sx + Math.round(5 * Math.cos((k * Math.PI) / 6)), sy + Math.round(5 * Math.sin((k * Math.PI) / 6))) / 12;
    if (v - ring < 0.08) continue;
    peaks.push({ sx, sy, v, l: Math.hypot(sx, sy) });
  }
  if (!peaks.length) return null;
  peaks.sort((p, q) => p.l - q.l);
  const sub = (p) => { const g = (a, b) => rho(p.sx + a, p.sy + b), dx = g(1, 0) - g(-1, 0), dxx = g(1, 0) + g(-1, 0) - 2 * g(0, 0), dy = g(0, 1) - g(0, -1), dyy = g(0, 1) + g(0, -1) - 2 * g(0, 0); return [p.sx - (dxx < 0 ? Math.max(-0.5, Math.min(0.5, dx / (2 * dxx))) : 0), p.sy - (dyy < 0 ? Math.max(-0.5, Math.min(0.5, dy / (2 * dyy))) : 0)]; };
  const a0 = peaks[0], b0 = peaks.find((p) => Math.abs(p.sx * a0.sy - p.sy * a0.sx) / (p.l * a0.l) > 0.3 && p !== a0);
  if (!b0) return null;
  const refine = (p) => { let best = sub(p); for (let k = 2; k <= 8; k++) { const tx = Math.round(best[0] * k), ty = Math.round(best[1] * k); if (Math.abs(tx) > mx || Math.abs(ty) > my) break; let m = null; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const v = rho(tx + a, ty + b); if (v >= 0.2 && (!m || v > m.v)) m = { sx: tx + a, sy: ty + b, v }; } if (!m) break; const s = sub(m); best = [s[0] / k, s[1] / k]; } return best; };
  const a = refine(a0), b = refine(b0);
  return { a: [a[0] * f, a[1] * f], b: [b[0] * f, b[1] * f], strength: r3(Math.min(a0.v, b0.v)) };
}
/** The tile of a lattice: phase bins, each holding the commonest value there. -> {nu, nv, T (3 per bin), inv} */
function buildTile(D, S, W, H, lat, use, step = 1, modal = true) {
  const [ax, ay] = lat.a, [bx, by] = lat.b, det = ax * by - ay * bx, inv = [by / det, -bx / det, -ay / det, ax / det];
  const nu = Math.max(2, Math.round(Math.hypot(ax, ay))), nv = Math.max(2, Math.round(Math.abs(det) / Math.hypot(ax, ay))), nb = nu * nv, LV = 40;
  const hist = modal ? new Uint32Array(nb * LV) : null, acc = new Float64Array(nb * 4);
  const bin = (x, y) => { let u = inv[0] * x + inv[1] * y, v = inv[2] * x + inv[3] * y; u -= Math.floor(u); v -= Math.floor(v); return Math.min(nv - 1, Math.floor(v * nv)) * nu + Math.min(nu - 1, Math.floor(u * nu)); };
  const ratio = (q) => { const o = q * 4, s = q * 3; return lum(D[o], D[o + 1], D[o + 2]) / lum(S[s], S[s + 1], S[s + 2]); };
  if (modal) for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) { const q = y * W + x; if (use && !use[q]) continue; hist[bin(x, y) * LV + Math.min(LV - 1, Math.floor(ratio(q) * 20))]++; }
  const mode = new Int16Array(nb).fill(-1);
  if (modal) for (let k = 0; k < nb; k++) { let m = 0, mi = -1; for (let l = 0; l < LV; l++) { const v = hist[k * LV + l] * 2 + (l > 0 ? hist[k * LV + l - 1] : 0) + (l < LV - 1 ? hist[k * LV + l + 1] : 0); if (v > m) { m = v; mi = l; } } mode[k] = mi; }
  let sse = 0, ns = 0;
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const q = y * W + x; if (use && !use[q]) continue;
    const k = bin(x, y), rt = ratio(q); if (modal && Math.abs(Math.floor(rt * 20) - mode[k]) > 1) continue;
    const o = q * 4, s = q * 3; acc[k * 4] += D[o] / S[s]; acc[k * 4 + 1] += D[o + 1] / S[s + 1]; acc[k * 4 + 2] += D[o + 2] / S[s + 2]; acc[k * 4 + 3]++; sse += rt * rt; ns++;
  }
  const T = new Float32Array(nb * 3); let within = sse;
  for (let k = 0; k < nb; k++) { const n = acc[k * 4]; if (acc[k * 4 + 3] > 0) { for (let c = 0; c < 3; c++) T[k * 3 + c] = acc[k * 4 + c] / acc[k * 4 + 3]; const l = lum(T[k * 3], T[k * 3 + 1], T[k * 3 + 2]); within -= l * l * acc[k * 4 + 3]; } else T[k * 3] = -1; void n; }
  // empty bins take a neighbour's value
  for (let pass = 0; pass < 6; pass++) { let left = 0; for (let k = 0; k < nb; k++) if (T[k * 3] < 0) { const u = k % nu, v = (k / nu) | 0; for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = ((v + dv + nv) % nv) * nu + ((u + du + nu) % nu); if (T[j * 3] >= 0) { T[k * 3] = T[j * 3]; T[k * 3 + 1] = T[j * 3 + 1]; T[k * 3 + 2] = T[j * 3 + 2]; break; } } if (T[k * 3] < 0) left++; } if (!left) break; }
  for (let k = 0; k < nb; k++) if (T[k * 3] < 0) T[k * 3] = T[k * 3 + 1] = T[k * 3 + 2] = 1;
  return { nu, nv, T, bin, spread: ns ? within / ns : 0 };
}
/** The lattice nudged (a tenth of a pixel at a time) to the sharpest tile over the trusted pixels. */
function tuneLattice(D, S, W, H, lat, use) {
  const step = Math.max(1, Math.round(Math.sqrt((W * H) / 150000)));
  let cur = { a: lat.a.slice(), b: lat.b.slice() }, best = buildTile(D, S, W, H, cur, use, step, false).spread;
  for (const d of [0.4, 0.15, 0.05]) for (let round = 0; round < 3; round++) { let moved = false;
    for (const key of ['a', 'b']) for (const ax of [0, 1]) for (const sg of [-1, 1]) { const t = { a: cur.a.slice(), b: cur.b.slice() }; t[key][ax] += sg * d; const v = buildTile(D, S, W, H, t, use, step, false).spread; if (v < best - 1e-9) { best = v; cur = t; moved = true; } }
    if (!moved) break; }
  return { ...lat, a: cur.a, b: cur.b };
}

// ---------- regions ----------
/**
 * Graph-based regions (Felzenszwalb-Huttenlocher) of an RGB(A) picture, 4-connected: neighbours join while the step
 * between them is no bigger than what each side already holds inside plus k / size; pieces under minSize join their
 * closest neighbour. inside (optional mask): only those pixels are segmented (others -1).
 * -> {label (Int32Array), count}. Deterministic.
 */
export function fhRegions(D, W, H, k, minSize, inside = null, stride = 4) {
  const N = W * H, par = new Int32Array(N), size = new Int32Array(N).fill(1), mx = new Float32Array(N);
  for (let q = 0; q < N; q++) par[q] = q;
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  // edges bucketed by weight (0..255)
  const cnt = new Int32Array(257), wOf = (a, b) => Math.min(255, Math.round(Math.max(Math.abs(D[a * stride] - D[b * stride]), Math.abs(D[a * stride + 1] - D[b * stride + 1]), Math.abs(D[a * stride + 2] - D[b * stride + 2]))));
  const ok = (q) => !inside || inside[q];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (!ok(q)) continue; if (x < W - 1 && ok(q + 1)) cnt[wOf(q, q + 1) + 1]++; if (y < H - 1 && ok(q + W)) cnt[wOf(q, q + W) + 1]++; }
  for (let i = 1; i <= 256; i++) cnt[i] += cnt[i - 1];
  const E = new Int32Array(cnt[256]), pos = Int32Array.from(cnt.subarray(0, 256));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (!ok(q)) continue; if (x < W - 1 && ok(q + 1)) E[pos[wOf(q, q + 1)]++] = q * 2; if (y < H - 1 && ok(q + W)) E[pos[wOf(q, q + W)]++] = q * 2 + 1; }
  let wi = 0;
  for (let e = 0; e < E.length; e++) { while (e >= cnt[wi + 1]) wi++; const q = E[e] >> 1, a = find(q), b = find(E[e] & 1 ? q + W : q + 1); if (a === b) continue; if (wi <= Math.min(mx[a] + k / size[a], mx[b] + k / size[b])) { par[b] = a; size[a] += size[b]; mx[a] = wi; } }
  for (let e = 0; e < E.length; e++) { const q = E[e] >> 1, a = find(q), b = find(E[e] & 1 ? q + W : q + 1); if (a !== b && (size[a] < minSize || size[b] < minSize)) { par[b] = a; size[a] += size[b]; } }
  const label = new Int32Array(N).fill(-1), id = new Map(); let count = 0;
  for (let q = 0; q < N; q++) { if (!ok(q)) continue; const r = find(q); let l = id.get(r); if (l === undefined) { l = count++; id.set(r, l); } label[q] = l; }
  return { label, count };
}
/** A 3 x 3 mean of an RGBA picture -> Float32Array (4 per pixel). */
export function box3(D, W, H) {
  const out = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let r = 0, g = 0, b = 0, n = 0; for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; const p = (yy * W + xx) * 4; r += D[p]; g += D[p + 1]; b += D[p + 2]; n++; } } const o = (y * W + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255; }
  return out;
}

// ---------- the subject ----------
/**
 * The subject of a picture -> {mask (1 = subject), box:[x0,y0,x1,y1], area, cover, touches, holes, hole_boxes, pieces,
 * other_pieces, rough, backdrop:{kind, tau, period?, strength?}, shadow_px, doubt:[{box, why}], bg}.
 * o: {tol?:28, holes?:true, mask?:{keep, drop, within, seed, bg_seed, seed_tol, image (a prepared {width,height,data})},
 *     toLocal?: picture pixels -> local pixels}. Hint coordinates are picture pixels, passed through toLocal.
 */
export function segment(img, o = {}) {
  const W = img.width, H = img.height, D = img.data, N = W * H, tol = Number(o.tol ?? 28), hint = o.mask && typeof o.mask === 'object' ? o.mask : {}, tl = o.toLocal ?? ((p) => p);
  if (!(tol > 0)) throw new Error('outline tol must be a positive number (colour distance 1..255; default 28)');
  const bad = Object.keys(hint).filter((k) => !['keep', 'drop', 'within', 'seed', 'bg_seed', 'seed_tol', 'image', 'pieces'].includes(k));
  if (bad.length) throw new Error(`mask: unknown field ${bad.join(', ')} (fields: keep, drop, within (polygons in picture pixels), seed, bg_seed (points), seed_tol, image (a hand-made mask picture), pieces:"all")`);
  const loc = (P) => P.map((p) => { if (!Array.isArray(p) || p.length < 2) throw new Error('mask points are [u, v] picture pixels'); return tl([Number(p[0]), Number(p[1])]); });
  // a hand-made mask is the answer
  if (hint.image) {
    const mi = hint.image; if (mi.width !== W || mi.height !== H) throw new Error(`mask.image must be the picture's size (${W} x ${H} after the ref's crop; got ${mi.width} x ${mi.height})`);
    const M = new Uint8Array(N); for (let q = 0; q < N; q++) M[q] = lum(mi.data[q * 4], mi.data[q * 4 + 1], mi.data[q * 4 + 2]) * (mi.data[q * 4 + 3] / 255) >= 128 ? 1 : 0;
    return finish(M, W, H, { kind: 'hand-made mask' }, o, { holes: 0, hole_boxes: [], shadow: 0, doubt: [], pre: M, hand: true });
  }
  const force = new Int8Array(N), tmp = new Uint8Array(N);
  let domain = null;
  for (const P of polys(hint.within, 'within')) { domain ??= new Uint8Array(N); fillPoly(domain, W, H, loc(P)); }
  if (domain) for (let q = 0; q < N; q++) if (!domain[q]) force[q] = -1;
  for (const P of polys(hint.keep, 'keep')) { tmp.fill(0); fillPoly(tmp, W, H, loc(P)); for (let q = 0; q < N; q++) if (tmp[q]) force[q] = 1; }
  for (const P of polys(hint.drop, 'drop')) { tmp.fill(0); fillPoly(tmp, W, H, loc(P)); for (let q = 0; q < N; q++) if (tmp[q]) force[q] = -1; }
  // seeds: a magic wand at the pixel (colours within seed_tol of the seed, joined to it)
  const stol = Number(hint.seed_tol ?? tol * 0.5), st = new Int32Array(N);
  const wand = (pt, v) => {
    const [fx, fy] = tl([Number(pt[0]), Number(pt[1])]), x0 = Math.round(fx), y0 = Math.round(fy);
    if (!(x0 >= 0 && y0 >= 0 && x0 < W && y0 < H)) throw new Error(`mask seed [${pt}] is outside the picture (${W} x ${H} after crop)`);
    let c = [0, 0, 0], n = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = x0 + a, y = y0 + b; if (x < 0 || y < 0 || x >= W || y >= H) continue; const q = (y * W + x) * 4; c[0] += D[q]; c[1] += D[q + 1]; c[2] += D[q + 2]; n++; }
    c = c.map((s) => s / n); const seen = new Uint8Array(N); let top = 0; st[top++] = y0 * W + x0; seen[y0 * W + x0] = 1;
    const ok = (q) => Math.max(Math.abs(D[q * 4] - c[0]), Math.abs(D[q * 4 + 1] - c[1]), Math.abs(D[q * 4 + 2] - c[2])) <= stol;
    while (top) { const q = st[--top], x = q % W; force[q] = v; for (const nq of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) if (nq >= 0 && nq < N && !seen[nq] && ok(nq)) { seen[nq] = 1; st[top++] = nq; } }
  };
  for (const p of points(hint.seed, 'seed')) wand(p, 1);
  for (const p of points(hint.bg_seed, 'bg_seed')) wand(p, -1);

  // the rim of the frame (or of the lasso): what the backdrop model is learned from
  const bw = Math.max(3, Math.round(Math.min(W, H) * 0.06)), band = [];
  if (domain) { const out = new Uint8Array(N); for (let q = 0; q < N; q++) out[q] = domain[q] ? 0 : 1; const dd = distTo(out, W, H); for (let q = 0; q < N; q++) if (domain[q] && dd[q] <= bw && force[q] <= 0) band.push(q); }
  else for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x < bw || y < bw || x >= W - bw || y >= H - bw) && force[y * W + x] <= 0) band.push(y * W + x);
  for (let q = 0; q < N; q++) if (force[q] < 0 && (!domain || domain[q])) band.push(q); // dropped areas are backdrop samples too
  if (band.length < 30) throw new Error('outline: no backdrop to learn from (the mask hints cover the whole rim). Give mask.bg_seed points on the backdrop or a wider picture');
  const sub = (list, cap) => { const k = Math.max(1, Math.ceil(list.length / cap)); return k === 1 ? list : list.filter((_, i) => i % k === 0); };
  const S = new Float32Array(N * 3), Bp = new Float32Array(N * 3), dist = new Float32Array(N);
  fitField(D, W, H, sub(band, 24000), 2, S);
  let Dd = D;
  const dOf = (P) => { for (let q = 0; q < N; q++) { const o4 = q * 4, o3 = q * 3; dist[q] = Math.max(Math.abs(Dd[o4] - P[o3]), Math.abs(Dd[o4 + 1] - P[o3 + 1]), Math.abs(Dd[o4 + 2] - P[o3 + 2])); } };
  dOf(S);
  const bandD = () => { const b = sub(band, 40000), v = new Float32Array(b.length); for (let i = 0; i < b.length; i++) v[i] = dist[b[i]]; return v; };
  let bd = bandD(), kind = 'smooth', lattice = null, tile = null, palette = null;
  // inside a lasso the backdrop is a scene: learned as a palette from the lasso's rim and the bg_seed areas
  const smoothOk = !domain && quantile(bd, 0.7) <= Math.max(10, tol * 0.5);
  /** What the rim reaches through pixels within t of the model (the sure backdrop, studs and noise left as islands). */
  const reach = (t) => {
    const R = new Uint8Array(N); let tp = 0; const sd = (q) => { if (!R[q] && force[q] <= 0 && (force[q] < 0 || dist[q] <= t)) { R[q] = 1; st[tp++] = q; } };
    if (domain) { for (let q = 0; q < N; q++) if (!domain[q]) sd(q); } else { for (let x = 0; x < W; x++) { sd(x); sd((H - 1) * W + x); } for (let y = 0; y < H; y++) { sd(y * W); sd(y * W + W - 1); } }
    while (tp) { const q = st[--tp], x = q % W; if (x > 0) sd(q - 1); if (x < W - 1) sd(q + 1); if (q >= W) sd(q - W); if (q < N - W) sd(q + W); }
    return R;
  };
  const sampleOf = (R, cap) => { const smp = [], stp = Math.max(1, Math.round(Math.sqrt(N / cap))); for (let y = 0; y < H; y += stp) for (let x = 0; x < W; x += stp) { const q = y * W + x; if (R[q] && (!domain || domain[q])) smp.push(q); } return smp; };
  {
    // the light field: the median colour of the sure backdrop in each cell of a coarse grid (studs and noise are a
    // minority there), cells the subject covers filled in from their neighbours; three rounds, each on what the rim
    // reaches with the field of the round before. A rim cell far from the rim's own smooth fit is the subject
    // touching the frame and is filled in too.
    const c = Math.max(16, Math.round(Math.min(W, H) / 12)), gw = Math.ceil(W / c), gh = Math.ceil(H / c), G = new Float32Array(gw * gh * 3), poly = Float32Array.from(S);
    const inBand = new Uint8Array(N); for (const q of band) inBand[q] = 1;
    let R = inBand;
    for (let it = 0; it < 3; it++) {
      const known = new Uint8Array(gw * gh);
      for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
        const vr = [], vg = [], vb = []; let tot = 0;
        for (let y = gy * c; y < Math.min(H, (gy + 1) * c); y += 2) for (let x = gx * c; x < Math.min(W, (gx + 1) * c); x += 2) { tot++; const q = y * W + x; if (!R[q]) continue; vr.push(D[q * 4]); vg.push(D[q * 4 + 1]); vb.push(D[q * 4 + 2]); }
        if (vr.length < Math.max(6, tot * 0.5)) continue;
        const m = [median(vr), median(vg), median(vb)], qc = Math.min(H - 1, gy * c + (c >> 1)) * W + Math.min(W - 1, gx * c + (c >> 1));
        if (it === 0 && Math.max(Math.abs(m[0] - poly[qc * 3]), Math.abs(m[1] - poly[qc * 3 + 1]), Math.abs(m[2] - poly[qc * 3 + 2])) > Math.max(14, 2.5 * median(bd))) continue;
        G.set(m, (gy * gw + gx) * 3); known[gy * gw + gx] = 1;
      }
      if (!known.some(Boolean)) break;
      // unknown cells: spread in from known neighbours, then relaxed (harmonic fill)
      const have = Uint8Array.from(known);
      for (let guard = 0; guard < gw + gh; guard++) { let left = 0; const nh = Uint8Array.from(have);
        for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) { const i = gy * gw + gx; if (have[i]) continue; let n = 0, a = 0, b = 0, d = 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = gx + dx, y = gy + dy; if (x < 0 || y < 0 || x >= gw || y >= gh || !have[y * gw + x]) continue; const j = (y * gw + x) * 3; a += G[j]; b += G[j + 1]; d += G[j + 2]; n++; } if (n) { G[i * 3] = a / n; G[i * 3 + 1] = b / n; G[i * 3 + 2] = d / n; nh[i] = 1; } else left++; }
        have.set(nh); if (!left) break; }
      for (let k = 0; k < 60; k++) for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) { const i = gy * gw + gx; if (known[i]) continue; let n = 0, a = 0, b = 0, d = 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = gx + dx, y = gy + dy; if (x < 0 || y < 0 || x >= gw || y >= gh) continue; const j = (y * gw + x) * 3; a += G[j]; b += G[j + 1]; d += G[j + 2]; n++; } G[i * 3] = a / n; G[i * 3 + 1] = b / n; G[i * 3 + 2] = d / n; }
      // bilinear between cell centres
      for (let y = 0; y < H; y++) { const fy = Math.max(0, Math.min(gh - 1, (y + 0.5) / c - 0.5)), y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
        for (let x = 0; x < W; x++) { const fx = Math.max(0, Math.min(gw - 1, (x + 0.5) / c - 0.5)), x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0, o = (y * W + x) * 3, a = (y0 * gw + x0) * 3, b = (y0 * gw + x1) * 3, d = (y1 * gw + x0) * 3, e = (y1 * gw + x1) * 3;
          for (let k = 0; k < 3; k++) S[o + k] = Math.max(1, (G[a + k] * (1 - tx) + G[b + k] * tx) * (1 - ty) + (G[d + k] * (1 - tx) + G[e + k] * tx) * ty); } }
      dOf(S); bd = bandD();
      if (it < 2) R = reach(Math.max(6, Math.min(tol, 4 * median(bd) + 5)));
    }
  }
  Bp.set(S);
  if (!smoothOk || quantile(bd, 0.98) > 8) {
    // textured: a repeating pattern (modelled and removed), else a scene (palette) when the rim is not smooth at all
    const t0 = Math.max(6, Math.min(tol, 4 * median(bd) + 5)), R = reach(t0), near = distTo(R, W, H);
    const Nl = new Float32Array(N), ok = new Uint8Array(N), lim = quantile(bd, 0.995) + 2, reachN = Math.max(5, Math.round(Math.min(W, H) / 24)); let nOk = 0;
    for (let q = 0; q < N; q++) { const o4 = q * 4, o3 = q * 3; Nl[q] = Math.max(-0.6, Math.min(0.6, lum(D[o4], D[o4 + 1], D[o4 + 2]) / lum(S[o3], S[o3 + 1], S[o3 + 2]) - 1)); ok[q] = near[q] <= reachN && dist[q] <= lim && (!domain || domain[q]) && force[q] <= 0 ? 1 : 0; nOk += ok[q]; }
    lattice = nOk > 2000 && !domain ? findLattice(Nl, ok, W, H) : null;
    if (lattice) {
      const dSmooth = Float32Array.from(dist), okD = () => { const v = []; const stp = Math.max(1, Math.round(Math.sqrt(N / 40000))); for (let y = 0; y < H; y += stp) for (let x = 0; x < W; x += stp) if (ok[y * W + x]) v.push(dist[y * W + x]); return v; }, q0 = quantile(okD(), 0.95);
      kind = 'pattern';
      lattice = tuneLattice(D, S, W, H, lattice, ok);
      tile = buildTile(D, S, W, H, lattice, ok, 1, true);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x, k = tile.bin(x, y) * 3, o3 = q * 3; Bp[o3] = S[o3] * tile.T[k]; Bp[o3 + 1] = S[o3 + 1] * tile.T[k + 1]; Bp[o3 + 2] = S[o3 + 2] * tile.T[k + 2]; }
      dOf(Bp);
      // the tile must explain the backdrop's outliers (the studs) better than the plain light field, else no pattern
      const q1 = quantile(okD(), 0.95);
      if (q1 > q0 * 0.85) { lattice = null; tile = null; kind = 'smooth'; dist.set(dSmooth); Bp.set(S); }
    }
    if (!lattice && !smoothOk) {
      kind = 'scene';
      const Bk = new Map(); for (const q of band) { const o4 = q * 4, k = ((D[o4] >> 4) << 8) | ((D[o4 + 1] >> 4) << 4) | (D[o4 + 2] >> 4), e = Bk.get(k) ?? [0, 0, 0, 0]; e[0] += D[o4]; e[1] += D[o4 + 1]; e[2] += D[o4 + 2]; e[3]++; Bk.set(k, e); }
      palette = [...Bk.values()].sort((p, q) => q[3] - p[3]).filter((e, i) => i === 0 || e[3] >= band.length * 0.01).slice(0, 24).map((e) => [e[0] / e[3], e[1] / e[3], e[2] / e[3]]);
      for (let q = 0; q < N; q++) { const o4 = q * 4, o3 = q * 3; let m = 1e9, mc = palette[0]; for (const c of palette) { const d = Math.max(Math.abs(D[o4] - c[0]), Math.abs(D[o4 + 1] - c[1]), Math.abs(D[o4 + 2] - c[2])); if (d < m) { m = d; mc = c; } } dist[q] = m; Bp[o3] = mc[0]; Bp[o3 + 1] = mc[1]; Bp[o3 + 2] = mc[2]; }
    }
  }
  bd = bandD();
  // a grainy picture (photo noise, a textured mat): distances are taken from a 3 x 3 mean, so tau can stay tight
  if (kind !== 'scene' && median(bd) > 3) { Dd = new Float32Array(N * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let r = 0, g = 0, b = 0, n = 0; for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; const p = (yy * W + xx) * 4; r += D[p]; g += D[p + 1]; b += D[p + 2]; n++; } } const o = (y * W + x) * 4; Dd[o] = r / n; Dd[o + 1] = g / n; Dd[o + 2] = b / n; } dOf(Bp); bd = bandD(); }
  const tau = kind === 'scene' ? Math.max(8, tol * 0.4) : Math.max(6, Math.min(tol, 4 * median(bd) + 5));
  // hue (5 x 5 mean) and brightness against the backdrop model
  const cr = new Float32Array(N), cg = new Float32Array(N), cs = new Float32Array(N), kOf = new Float32Array(N);
  { const I = new Float64Array((W + 1) * (H + 1) * 3);
    for (let y = 0; y < H; y++) { let a = 0, b = 0, c = 0; for (let x = 0; x < W; x++) { const o4 = (y * W + x) * 4; a += D[o4]; b += D[o4 + 1]; c += D[o4 + 2]; const i = ((y + 1) * (W + 1) + x + 1) * 3, u = (y * (W + 1) + x + 1) * 3; I[i] = I[u] + a; I[i + 1] = I[u + 1] + b; I[i + 2] = I[u + 2] + c; } }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const x0 = Math.max(0, x - 2), x1 = Math.min(W, x + 3), y0 = Math.max(0, y - 2), y1 = Math.min(H, y + 3), s = (c) => I[(y1 * (W + 1) + x1) * 3 + c] - I[(y0 * (W + 1) + x1) * 3 + c] - I[(y1 * (W + 1) + x0) * 3 + c] + I[(y0 * (W + 1) + x0) * 3 + c]; const r = s(0), g = s(1), b = s(2), t = Math.max(1, r + g + b), q = y * W + x; cr[q] = r / t; cg[q] = g / t; cs[q] = t / ((x1 - x0) * (y1 - y0)); const o4 = q * 4, o3 = q * 3; kOf[q] = lum(D[o4], D[o4 + 1], D[o4 + 2]) / Math.max(1, lum(Bp[o3], Bp[o3 + 1], Bp[o3 + 2])); } }
  const hueOff = (q) => { const o3 = q * 3, sb = Bp[o3] + Bp[o3 + 1] + Bp[o3 + 2]; return Math.max(Math.abs(cr[q] - Bp[o3] / sb), Math.abs(cg[q] - Bp[o3 + 1] / sb)); };
  // pass A. A shadow: backdrop made darker (to no less than 35% of its brightness) with its hue kept (2% + noise),
  // entered only by a soft step (5% of the brightness a pixel). The backdrop = what the rim reaches.
  const lit = new Uint8Array(N), sh = new Uint8Array(N);
  // (the light field under the subject is a guess from its surroundings: the same hue up to 25% brighter counts too)
  for (let q = 0; q < N; q++) { if (dist[q] <= tau) lit[q] = 1; else if (kind !== 'scene' && kOf[q] >= 0.35 && kOf[q] < 1.25 && hueOff(q) <= 0.02 + 0.6 / cs[q]) sh[q] = 1; }
  const bg = new Uint8Array(N); let top = 0, shadow = 0;
  const flood = (bgLike, shLike, soft) => {
    bg.fill(0); top = 0; shadow = 0;
    const seedQ = (q) => { if (!bg[q] && bgLike(q)) { bg[q] = 1; st[top++] = q; } };
    if (domain) { for (let q = 0; q < N; q++) if (!domain[q]) seedQ(q); }
    else { for (let x = 0; x < W; x++) { seedQ(x); seedQ((H - 1) * W + x); } for (let y = 0; y < H; y++) { seedQ(y * W); seedQ(y * W + W - 1); } }
    for (let q = 0; q < N; q++) if (force[q] < 0) seedQ(q);
    const go = (p, q) => { if (bg[q] || force[q] > 0) return; if (bgLike(q)) { bg[q] = 1; st[top++] = q; } else if (shLike(q) && Math.abs(kOf[q] - Math.min(1, kOf[p])) <= soft) { bg[q] = 1; shadow++; st[top++] = q; } };
    while (top) { const q = st[--top], x = q % W; if (x > 0) go(q, q - 1); if (x < W - 1) go(q, q + 1); if (q >= W) go(q, q - W); if (q < N - W) go(q, q + W); }
  };
  flood((q) => force[q] < 0 || (force[q] === 0 && lit[q] === 1), (q) => sh[q] === 1, 0.05);
  // pass B. Two colour models (hue x brightness): the subject from what pass A left standing and is clearly not
  // backdrop, the backdrop from its lit pixels (a shadow = that hue, drifted, darker). A pixel counts as backdrop or
  // shadow only when the backdrop model explains it better than the subject model: a dark part of the subject that
  // a contact shadow runs into stays subject, a metal part with the mat's brightness is not cut as a hole.
  const RB = 40, KB = 12, hb = (q) => (Math.min(KB - 1, Math.floor(kOf[q] * 5)) * RB + Math.max(0, Math.min(RB - 1, Math.floor((cg[q] - 0.08) * 80)))) * RB + Math.max(0, Math.min(RB - 1, Math.floor((cr[q] - 0.08) * 80)));
  const Hf = new Float32Array(RB * RB * KB), Hb = new Float32Array(RB * RB * KB), Hs = new Float32Array(RB * RB); let nf = 0, nbg = 0;
  if (kind !== 'scene') for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const q = y * W + x; if (force[q] < 0) continue; if (bg[q]) { if (lit[q]) { Hb[hb(q)]++; Hs[hb(q) % (RB * RB)]++; nbg++; } continue; } if (lit[q] || sh[q]) continue; if (bg[q - 2] || bg[q + 2] || bg[q - 2 * W] || bg[q + 2 * W]) continue; if (y >= 3 && y < H - 3 && x >= 3 && x < W - 3 && (sh[q - 3] || sh[q + 3] || sh[q - 3 * W] || sh[q + 3 * W] || sh[q - 2 * W - 2] || sh[q - 2 * W + 2] || sh[q + 2 * W - 2] || sh[q + 2 * W + 2])) continue; Hf[hb(q)]++; nf++; }
  let veto = () => false;
  if (nf >= Math.max(200, N * 0.002) && nbg >= 200) {
    const blur3 = (A, nk) => { const T = new Float32Array(A.length); for (let k = 0; k < nk; k++) for (let g = 0; g < RB; g++) for (let r = 0; r < RB; r++) { let s = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const rr = r + a, gg = g + b; if (rr >= 0 && rr < RB && gg >= 0 && gg < RB) s += A[(k * RB + gg) * RB + rr]; } T[(k * RB + g) * RB + r] = s / 9; } if (nk > 1) { const U = new Float32Array(A.length); for (let k = 0; k < nk; k++) for (let i = 0; i < RB * RB; i++) U[k * RB * RB + i] = (T[k * RB * RB + i] * 2 + (k > 0 ? T[(k - 1) * RB * RB + i] : 0) + (k < nk - 1 ? T[(k + 1) * RB * RB + i] : 0)) / 4; return U; } return T; };
    const F = blur3(Hf, KB), B2 = blur3(Hb, KB); let Sx = blur3(blur3(blur3(Hs, 1), 1), 1);
    for (let i = 0; i < F.length; i++) { F[i] /= nf; B2[i] /= nbg; } for (let i = 0; i < Sx.length; i++) Sx[i] /= nbg * 4;
    veto = (q) => { const i = hb(q); return F[i] > Math.max(B2[i], kOf[q] < 0.97 ? Sx[i % (RB * RB)] : 0) && F[i] > 2e-5; };
    const sh2 = new Uint8Array(N), lit2 = new Uint8Array(N);
    for (let q = 0; q < N; q++) { if (lit[q]) lit2[q] = veto(q) ? 0 : 1; else if (kOf[q] >= 0.25 && kOf[q] < 1.25 && hueOff(q) <= (kOf[q] < 1 ? 0.07 : 0.02) + 3 / cs[q] && !veto(q)) sh2[q] = 1; }
    lit.set(lit2); sh.set(sh2);
    // the vote is taken per small region of the picture (regions follow the picture's own edges), so the edge of
    // the subject sits on an edge of the picture and single pixels do not leak
    const fr = fhRegions(box3(D, W, H), W, H, 24, 10), nAll = new Int32Array(fr.count), nBg = new Int32Array(fr.count);
    for (let q = 0; q < N; q++) { const l = fr.label[q]; nAll[l]++; if (force[q] < 0 || (force[q] === 0 && (lit[q] || sh[q]))) nBg[l]++; }
    const vote = () => { nAll.fill(0); nBg.fill(0); for (let q = 0; q < N; q++) { const l = fr.label[q]; nAll[l]++; if (force[q] < 0 || (force[q] === 0 && (lit[q] || sh[q]))) nBg[l]++; } for (let q = 0; q < N; q++) { const l = fr.label[q], b = nBg[l] * 2 >= nAll[l]; if (b) { if (!lit[q] && !sh[q]) sh[q] = 1; } else { lit[q] = 0; sh[q] = 0; } } };
    vote();
    flood((q) => force[q] < 0 || (force[q] === 0 && lit[q] === 1), (q) => sh[q] === 1, 0.12);
    // two more rounds with both models learned from the result so far (backdrop and shadow as found, the subject
    // two pixels inside its edge): what one round got mostly right corrects its own stragglers
    for (let round = 0; round < (o.rounds ?? 2); round++) {
      Hf.fill(0); Hb.fill(0); let n1 = 0, n2 = 0;
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const q = y * W + x, b = lit[q] || sh[q]; if (b) { if (lit[q - 2] + sh[q - 2] && lit[q + 2] + sh[q + 2] && lit[q - 2 * W] + sh[q - 2 * W] && lit[q + 2 * W] + sh[q + 2 * W]) { Hb[hb(q)]++; n2++; } } else if (!(lit[q - 2] + sh[q - 2] + lit[q + 2] + sh[q + 2] + lit[q - 2 * W] + sh[q - 2 * W] + lit[q + 2 * W] + sh[q + 2 * W])) { Hf[hb(q)]++; n1++; } }
      if (n1 < 200 || n2 < 200) break;
      const F2 = blur3(Hf, KB), B3 = blur3(Hb, KB); for (let i = 0; i < F2.length; i++) { F2[i] /= n1; B3[i] /= n2; }
      for (let q = 0; q < N; q++) { if (!(lit[q] || sh[q])) continue; const i = hb(q); if (F2[i] > B3[i]) { lit[q] = 0; sh[q] = 0; } }
      vote();
      flood((q) => force[q] < 0 || (force[q] === 0 && lit[q] === 1), (q) => sh[q] === 1, 0.12);
    }
  }
  const shadowLike = sh;
  let M = new Uint8Array(N); for (let q = 0; q < N; q++) M[q] = bg[q] ? 0 : 1;
  const pre = Uint8Array.from(M);
  // holes: backdrop (lit or shadowed) seen through the subject
  let holes = 0; const hole_boxes = [], doubt = []; let tileMean = 1; if (tile) { let s = 0; for (let k = 0; k < tile.nu * tile.nv; k++) s += lum(tile.T[k * 3], tile.T[k * 3 + 1], tile.T[k * 3 + 2]); tileMean = s / (tile.nu * tile.nv); }
  let cc = comps(M, W, H);
  if (!cc.sizes.length) throw new Error('outline: no subject found (the whole picture reads as backdrop). Lower tol, or mark the subject: mask:{seed:[[u,v]]} or mask:{keep:[[polygon]]}');
  const big0 = cc.sizes.indexOf(Math.max(...cc.sizes)), area0 = cc.sizes[big0];
  if (o.holes !== false) {
    const Hm = new Uint8Array(N); for (let q = 0; q < N; q++) Hm[q] = M[q] && force[q] <= 0 && cc.label[q] === big0 && (lit[q] || shadowLike[q]) ? 1 : 0;
    // close by one pixel so noise does not break a hole apart
    const g = Uint8Array.from(Hm); for (let q = 0; q < N; q++) if (Hm[q]) { const x = q % W; if (x > 0) g[q - 1] = 1; if (x < W - 1) g[q + 1] = 1; if (q >= W) g[q - W] = 1; if (q < N - W) g[q + W] = 1; }
    const s = Uint8Array.from(g); for (let q = 0; q < N; q++) if (g[q]) { const x = q % W; if (x === 0 || x === W - 1 || q < W || q >= N - W || !g[q - 1] || !g[q + 1] || !g[q - W] || !g[q + W]) s[q] = Hm[q]; }
    // pieces of it: neighbours join only by a soft step in brightness (12%), so a pocket of backdrop does not merge with a part of the subject beside it
    const hc = { label: new Int32Array(N).fill(-1), sizes: [] };
    for (let s0 = 0; s0 < N; s0++) { if (!s[s0] || hc.label[s0] >= 0) continue; const id = hc.sizes.length; let n = 0, tp = 0; st[tp++] = s0; hc.label[s0] = id; while (tp) { const q = st[--tp], x = q % W; n++; for (const nq of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) if (nq >= 0 && nq < N && s[nq] && hc.label[nq] < 0 && Math.abs(kOf[nq] - kOf[q]) <= 0.12) { hc.label[nq] = id; st[tp++] = nq; } } hc.sizes.push(n); }
    const minA = Math.max(30, area0 * 0.0008), stat = hc.sizes.map(() => ({ n: 0, lit: 0, x0: W, y0: H, x1: 0, y1: 0, rim: 0, out: 0, m: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, studs: 0 }));
    for (let q = 0; q < N; q++) { const l = hc.label[q]; if (l < 0) continue; const t = stat[l], x = q % W, y = (q / W) | 0; t.n++; if (lit[q]) t.lit++; if (tile) { const kb = tile.bin(x, y) * 3, tx = lum(tile.T[kb], tile.T[kb + 1], tile.T[kb + 2]), o3 = q * 3, ty = lum(D[q * 4], D[q * 4 + 1], D[q * 4 + 2]) / lum(S[o3], S[o3 + 1], S[o3 + 2]); t.m++; t.sx += tx; t.sy += ty; t.sxx += tx * tx; t.syy += ty * ty; t.sxy += tx * ty; if (Math.abs(tx - tileMean) > 0.04) t.studs++; } for (const nq of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) if (nq >= 0 && nq < N && hc.label[nq] !== l) { t.rim++; if (bg[nq]) t.out++; } if (x < t.x0) t.x0 = x; if (x + 1 > t.x1) t.x1 = x + 1; if (y < t.y0) t.y0 = y; if (y + 1 > t.y1) t.y1 = y + 1; }
    // a hole is big enough and not a sliver; on a patterned backdrop it must show the pattern's own values (lit part)
    // a hole is big enough, not a sliver, and enclosed by the subject (a backdrop-coloured part on the subject's own rim is not a hole).
    // Through a hole in front of a patterned backdrop the pattern shows: where the tile says studs (30 px or more) the
    // picture must follow it (correlation 0.3), else it is a dark part of the subject
    const follows = (t) => { if (!tile || t.studs < 30) return true; const vx = t.sxx / t.m - (t.sx / t.m) ** 2, vy = t.syy / t.m - (t.sy / t.m) ** 2; return vx > 1e-9 && vy > 1e-9 && (t.sxy / t.m - (t.sx / t.m) * (t.sy / t.m)) / Math.sqrt(vx * vy) >= 0.3; };
    const keep = stat.map((t) => t.n >= minA && t.n >= 0.18 * (t.x1 - t.x0) * (t.y1 - t.y0) && t.out <= t.rim * 0.1 && follows(t));
    for (let q = 0; q < N; q++) if (hc.label[q] >= 0 && keep[hc.label[q]] && force[q] <= 0) M[q] = 0;
    // an opening is often cut short of its rim: the backdrop seen through it lies in the subject's shadow and drifts from
    // the backdrop model. Each opening grows on (by at most 3% of the short side) through pixels that match the mean colour
    // of the backdrop found near them clearly better than the mean colour of the subject near them
    if (kind !== 'scene' && o.snap !== false && keep.some(Boolean)) {
      const Bx = box3(D, W, H), far = Math.max(4, Math.round(Math.min(W, H) * Number(o.snap ?? 0.03))), R = far * 2, W1 = W + 1, I = new Float64Array(W1 * (H + 1) * 8);
      for (let y = 0; y < H; y++) { const a = new Float64Array(8); for (let x = 0; x < W; x++) { const q = y * W + x, k = M[q] ? 4 : 0; a[k] += Bx[q * 4]; a[k + 1] += Bx[q * 4 + 1]; a[k + 2] += Bx[q * 4 + 2]; a[k + 3]++; const i = ((y + 1) * W1 + x + 1) * 8, u = (y * W1 + x + 1) * 8; for (let c = 0; c < 8; c++) I[i + c] = I[u + c] + a[c]; } }
      const near = (p, q) => { const x = q % W, y = (q / W) | 0, x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1), s = (c) => I[(y1 * W1 + x1) * 8 + c] - I[(y0 * W1 + x1) * 8 + c] - I[(y1 * W1 + x0) * 8 + c] + I[(y0 * W1 + x0) * 8 + c]; const nb = s(3), nf = s(7); if (nb < 30 || nf < 30) return false; let db = 0, df = 0; for (let c = 0; c < 3; c++) { db = Math.max(db, Math.abs(Bx[q * 4 + c] - s(c) / nb)); df = Math.max(df, Math.abs(Bx[q * 4 + c] - s(4 + c) / nf)); } return db < 0.6 * df && db <= Math.max(12, tau); };
      const depth = new Uint16Array(N); let cur = [], nxt = [];
      for (let q = 0; q < N; q++) if (!M[q] && hc.label[q] >= 0 && keep[hc.label[q]]) cur.push(q);
      const tryGo = (p, q) => { if (!M[q] || force[q] > 0 || cc.label[q] !== big0 || !near(p, q)) return; M[q] = 0; depth[q] = depth[p] + 1; if (depth[q] < far) nxt.push(q); };
      while (cur.length) { for (const q of cur) { const x = q % W; if (x > 0) tryGo(q, q - 1); if (x < W - 1) tryGo(q, q + 1); if (q >= W) tryGo(q, q - W); if (q < N - W) tryGo(q, q + W); } cur = nxt; nxt = []; }
    }
    stat.forEach((t, i) => { if (!keep[i]) return; holes++; hole_boxes.push([t.x0, t.y0, t.x1, t.y1]); if (kind === 'smooth' && t.lit < t.n * 0.5) doubt.push({ box: [t.x0, t.y0, t.x1, t.y1], why: 'a hole cut through shadow-coloured pixels: if the subject is solid here mark it (mask:{keep:[polygon]} or mask:{seed:[[u,v]]})' }); });
  }
  // edge snap. A contact shadow deepens toward the subject until no colour rule holds, so the cut stops short of the
  // real edge (outside, and inside every opening). From the backdrop found so far the cut moves on through pixels
  // darker than the backdrop with its hue, as long as the picture stays smooth (no step over 4% of the brightness,
  // no edge under the pixel), by at most 3% of the picture's short side: it stops on the first visible edge.
  let snapped = 0;
  if (kind !== 'scene' && o.snap !== false) {
    const Bx = box3(D, W, H), far = Math.max(4, Math.round(Math.min(W, H) * Number(o.snap ?? 0.03))), depth = new Uint16Array(N);
    const lumB = (q) => lum(Bx[q * 4], Bx[q * 4 + 1], Bx[q * 4 + 2]), stepB = (p, q) => Math.max(Math.abs(Bx[p * 4] - Bx[q * 4]), Math.abs(Bx[p * 4 + 1] - Bx[q * 4 + 1]), Math.abs(Bx[p * 4 + 2] - Bx[q * 4 + 2]));
    let cur = [], nxt = [];
    for (let q = 0; q < N; q++) { if (M[q]) continue; const x = q % W; if ((x > 0 && M[q - 1]) || (x < W - 1 && M[q + 1]) || (q >= W && M[q - W]) || (q < N - W && M[q + W])) cur.push(q); }
    const flat = (q) => { const x = q % W; if (x < 1 || x >= W - 1 || q < W || q >= N - W) return false; const lim = Math.max(2, 0.04 * lumB(q)); return stepB(q - 1, q + 1) <= lim * 1.5 && stepB(q - W, q + W) <= lim * 1.5; };
    const tryGo = (p, q) => { if (!M[q] || force[q] > 0 || (main0 && cc.label[q] !== big0)) return; if (kOf[q] >= 0.9 || kOf[q] < 0.05) return; if (hueOff(q) > 0.07 + 3 / cs[q]) return; if (stepB(p, q) > Math.max(2, 0.04 * lumB(p)) || !flat(q)) return; M[q] = 0; depth[q] = depth[p] + 1; snapped++; if (depth[q] < far) nxt.push(q); };
    const main0 = true;
    while (cur.length) { for (const q of cur) { const x = q % W; if (x > 0) tryGo(q, q - 1); if (x < W - 1) tryGo(q, q + 1); if (q >= W) tryGo(q, q - W); if (q < N - W) tryGo(q, q + W); } cur = nxt; nxt = []; }
  }
  if (o.holes === false) { const out = new Uint8Array(N).fill(1); top = 0; const sd = (q) => { if (out[q] && !M[q]) { out[q] = 0; st[top++] = q; } }; for (let x = 0; x < W; x++) { sd(x); sd((H - 1) * W + x); } for (let y = 0; y < H; y++) { sd(y * W); sd(y * W + W - 1); } while (top) { const q = st[--top], x = q % W; if (x > 0) sd(q - 1); if (x < W - 1) sd(q + 1); if (q >= W) sd(q - W); if (q < N - W) sd(q + W); } M = out; }
  // areas that read as backdrop but sit near the limit, solid, and against the subject: maybe a part of it with the backdrop's colour
  { const Q = new Uint8Array(N); for (let q = 0; q < N; q++) Q[q] = bg[q] && lit[q] && force[q] === 0 && dist[q] >= tau * 0.45 ? 1 : 0;
    const qc = comps(Q, W, H), qs = qc.sizes.map(() => ({ n: 0, x0: W, y0: H, x1: 0, y1: 0, touch: 0 }));
    for (let q = 0; q < N; q++) { const l = qc.label[q]; if (l < 0) continue; const t = qs[l], x = q % W, y = (q / W) | 0; t.n++; if (x < t.x0) t.x0 = x; if (x + 1 > t.x1) t.x1 = x + 1; if (y < t.y0) t.y0 = y; if (y + 1 > t.y1) t.y1 = y + 1; if ((x > 0 && M[q - 1]) || (x < W - 1 && M[q + 1]) || (q >= W && M[q - W]) || (q < N - W && M[q + W])) t.touch++; }
    for (const t of qs.filter((t) => t.n >= Math.max(80, area0 * 0.004) && t.touch >= 8 && t.n >= 0.35 * (t.x1 - t.x0) * (t.y1 - t.y0)).sort((p, q) => q.n - p.n).slice(0, 6)) doubt.push({ box: [t.x0, t.y0, t.x1, t.y1], why: `${t.n} px here read as backdrop but differ from it a little and touch the subject: if this is a part of the subject with the backdrop's colour, mark it: mask:{seed:[[u,v]]} (a point inside it) or mask:{keep:[polygon]}` }); }
  const info = { kind, tau: r3(tau), ...(lattice ? { period_px: [lattice.a.map(r3), lattice.b.map(r3)], strength: lattice.strength } : {}), ...(palette ? { colours: palette.length } : {}) };
  return finish(M, W, H, info, o, { holes, hole_boxes, shadow, doubt, pre, dist, tau, force, main: hint.pieces === 'all' ? null : { label: cc.label, big: big0 } });
}

/** Pieces, boxes, the doubtful places and the roughness of a mask. */
function finish(M0, W, H, info, o, x) {
  const N = W * H; let M = M0;
  let cc = comps(M, W, H);
  if (!cc.sizes.length) throw new Error('outline: the mask is empty');
  const order = cc.sizes.map((n, i) => [n, i]).sort((p, q) => q[0] - p[0]), bigN = order[0][0], other = [];
  // the subject = the largest piece and what was part of it before holes were cut (islands inside a hole); a hand-made mask keeps every piece
  const keepL = new Uint8Array(cc.sizes.length); keepL[order[0][1]] = 1;
  if (x.hand || (o.mask && o.mask.pieces === 'all')) { for (const [n, i] of order) if (n >= Math.max(12, bigN * 0.002)) keepL[i] = 1; }
  else if (x.main) { const firstQ = new Int32Array(cc.sizes.length).fill(-1); for (let q = 0; q < N; q++) { const l = cc.label[q]; if (l >= 0 && firstQ[l] < 0) firstQ[l] = q; } for (const [n, i] of order) if (n >= Math.max(12, bigN * 0.0005) && x.main.label[firstQ[i]] === x.main.big) keepL[i] = 1; }
  const boxes = cc.sizes.map(() => [W, H, 0, 0]);
  for (let q = 0; q < N; q++) { const l = cc.label[q]; if (l < 0) continue; const b = boxes[l], px = q % W, py = (q / W) | 0; if (px < b[0]) b[0] = px; if (px + 1 > b[2]) b[2] = px + 1; if (py < b[1]) b[1] = py; if (py + 1 > b[3]) b[3] = py + 1; }
  for (const [n, i] of order) if (!keepL[i] && n >= Math.max(40, bigN * 0.01)) other.push({ box: boxes[i], area: n });
  M = new Uint8Array(N); let area = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let q = 0; q < N; q++) if (cc.label[q] >= 0 && keepL[cc.label[q]]) { M[q] = 1; area++; const px = q % W, py = (q / W) | 0; if (px < x0) x0 = px; if (px + 1 > x1) x1 = px + 1; if (py < y0) y0 = py; if (py + 1 > y1) y1 = py + 1; }
  const touches = []; if (x0 === 0) touches.push('left'); if (x1 === W) touches.push('right'); if (y0 === 0) touches.push('top'); if (y1 === H) touches.push('bottom');
  const doubt = x.doubt.slice();
  // roughness of the rim: boundary steps that turn back on themselves (a clean edge has few)
  let edgeN = 0, turns = 0;
  for (let y = 1; y < H - 1; y++) for (let px = 1; px < W - 1; px++) { const q = y * W + px; if (!M[q]) continue; const n4 = M[q - 1] + M[q + 1] + M[q - W] + M[q + W]; if (n4 === 4) continue; edgeN++; if (n4 <= 1) turns++; }
  const rough = r3(edgeN ? turns / edgeN : 0);
  if (x.dist) {
    // weak rim: boundary pixels whose inside (3 px in) is within 1.6 tau of the backdrop model, gathered in cells
    const cw = Math.max(16, Math.round(Math.max(x1 - x0, y1 - y0) / 12)), cells = new Map();
    for (let y = Math.max(3, y0); y < Math.min(H - 3, y1); y++) for (let px = Math.max(3, x0); px < Math.min(W - 3, x1); px++) {
      const q = y * W + px; if (!M[q] || (M[q - 1] && M[q + 1] && M[q - W] && M[q + W])) continue; if (x.force[q] > 0) continue;
      let m = 0, n = 0; for (const d of [-3, 3, -3 * W, 3 * W, -2 * W - 2, -2 * W + 2, 2 * W - 2, 2 * W + 2]) if (M[q + d]) { m += x.dist[q + d]; n++; }
      const key = ((y - y0) / cw | 0) * 4096 + ((px - x0) / cw | 0), c = cells.get(key) ?? { n: 0, weak: 0 }; c.n++; if (n && m / n <= x.tau * 1.6) c.weak++; cells.set(key, c);
    }
    const weak = [...cells.entries()].filter(([, c]) => c.weak >= 8 && c.weak >= c.n * 0.35).map(([k, c]) => ({ gx: k % 4096, gy: (k / 4096) | 0, weak: c.weak }));
    // neighbouring weak cells join into one box, three cells a side at most: a box names a place, not half the picture
    const used = new Set();
    for (const c of weak.sort((p, q) => q.weak - p.weak)) { const id = `${c.gx},${c.gy}`; if (used.has(id)) continue; let bx0 = c.gx, by0 = c.gy, bx1 = c.gx, by1 = c.gy, grown = true, total = 0; const mine = [];
      while (grown) { grown = false; for (const d of weak) { const k = `${d.gx},${d.gy}`; if (used.has(k)) continue; if (d.gx >= bx0 - 1 && d.gx <= bx1 + 1 && d.gy >= by0 - 1 && d.gy <= by1 + 1 && Math.max(bx1, d.gx) - Math.min(bx0, d.gx) < 3 && Math.max(by1, d.gy) - Math.min(by0, d.gy) < 3) { used.add(k); mine.push(d); total += d.weak; bx0 = Math.min(bx0, d.gx); by0 = Math.min(by0, d.gy); bx1 = Math.max(bx1, d.gx); by1 = Math.max(by1, d.gy); grown = true; } } }
      doubt.push({ box: [x0 + bx0 * cw, y0 + by0 * cw, Math.min(W, x0 + (bx1 + 1) * cw), Math.min(H, y0 + (by1 + 1) * cw)], why: `${total} px of the rim here have the backdrop's own colour: the edge may be wrong. Check the picture and mark it: mask:{keep:[polygon]} (subject) or mask:{drop:[polygon]} (backdrop)` }); }
  }
  return { mask: M, box: [x0, y0, x1, y1], area, cover: r3(area / N), touches, holes: x.holes, hole_boxes: x.hole_boxes, pieces: 1 + other.length, other_pieces: other, rough, backdrop: info, shadow_px: x.shadow, doubt: doubt.slice(0, 12), bg: info.kind };
}

// ---------- the subject's parts as closed regions ----------
const HUES = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];
/** A tone word and a material guess from a region's mean colour and how much its brightness varies. */
export function toneOf(r, g, b, sd) {
  const l = lum(r, g, b), mxc = Math.max(r, g, b), mnc = Math.min(r, g, b), sat = mxc ? (mxc - mnc) / mxc : 0;
  let h = 0; if (mxc > mnc) { h = mxc === r ? ((g - b) / (mxc - mnc)) % 6 : mxc === g ? (b - r) / (mxc - mnc) + 2 : (r - g) / (mxc - mnc) + 4; h = (h * 60 + 360) % 360; }
  const hue = HUES[[15, 45, 70, 160, 200, 260, 300, 345].findIndex((e) => h < e)] ?? 'red', light = l < 55 ? 'dark' : l < 135 ? 'mid' : 'light';
  const strong = sat > 0.45 && mxc > 70, tone = strong ? `${light} ${hue}` : `${light}${sat > 0.22 ? ` ${hue}-grey` : ' grey'}`;
  const guess = strong ? (l > 150 ? 'light / lens / marking' : 'accent (paint, anodised or coloured part)') : l >= 135 ? (sd > 22 ? 'bare metal (bright, uneven)' : 'light paint or plate') : l < 55 ? (sd < 9 ? 'dark polymer / rubber / deep recess' : 'dark metal') : sd > 20 ? 'worn or brushed metal' : 'painted metal / polymer';
  return { tone, guess, hex: '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') };
}
/**
 * The inside of the subject cut into closed regions (one per visible part: housing, tube, rail, pad, cut-out, panel),
 * nested at four levels of detail. Fine regions come from the picture's own edges (fhRegions on a 3 x 3 mean); they are
 * then merged pair by pair, weakest shared edge first (edge step and mean colour difference, small regions first),
 * and a level is the state of that merge at a region count. o: {counts?:[10,40,120,400], k?:14}.
 * -> {W, H, levels:[{level, count, label (Int32Array, -1 outside)}], fine}. Levels nest: a level-2 region lies
 * inside exactly one level-1 region.
 */
export function regionLevels(img, M, o = {}) {
  const W = img.width, H = img.height, N = W * H, B = box3(img.data, W, H); let total = 0; for (let q = 0; q < N; q++) if (M[q]) total++;
  const counts = (o.counts ?? [10, 40, 120, 400]).map((c) => Math.max(1, Math.round(c)));
  const f0 = fhRegions(B, W, H, Number(o.k ?? 14), Math.max(8, Math.round(total * 0.00004)), M), n0 = f0.count, L0 = f0.label;
  const area = new Float64Array(n0), col = new Float64Array(n0 * 3);
  for (let q = 0; q < N; q++) { const l = L0[q]; if (l < 0) continue; area[l]++; col[l * 3] += B[q * 4]; col[l * 3 + 1] += B[q * 4 + 1]; col[l * 3 + 2] += B[q * 4 + 2]; }
  // adjacency: shared edge length and the colour step across it
  const adj = Array.from({ length: n0 }, () => new Map());
  const link = (a, b, w) => { if (a === b || a < 0 || b < 0) return; let e = adj[a].get(b); if (!e) { e = { len: 0, step: 0 }; adj[a].set(b, e); adj[b].set(a, e); } e.len++; e.step += w; };
  const stepOf = (p, q) => Math.max(Math.abs(B[p * 4] - B[q * 4]), Math.abs(B[p * 4 + 1] - B[q * 4 + 1]), Math.abs(B[p * 4 + 2] - B[q * 4 + 2]));
  const peri = new Float64Array(n0); // rim length of each region (shared edges and silhouette)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x, l = L0[q]; if (l < 0) continue; const r = x < W - 1 ? L0[q + 1] : -1, d = y < H - 1 ? L0[q + W] : -1; if (r !== l) { peri[l]++; if (r >= 0) { peri[r]++; link(l, r, stepOf(q, q + 1)); } } if (d !== l) { peri[l]++; if (d >= 0) { peri[d]++; link(l, d, stepOf(q, q + W)); } } if (x === 0 || L0[q - 1] < 0) peri[l]++; if (y === 0 || L0[q - W] < 0) peri[l]++; }
  const par = new Int32Array(n0), ver = new Int32Array(n0); for (let i = 0; i < n0; i++) par[i] = i;
  const cost = (a, b, e) => { const cd = Math.max(Math.abs(col[a * 3] / area[a] - col[b * 3] / area[b]), Math.abs(col[a * 3 + 1] / area[a] - col[b * 3 + 1] / area[b]), Math.abs(col[a * 3 + 2] / area[a] - col[b * 3 + 2] / area[b])); const base = 0.6 * (e.step / e.len) + 0.4 * cd, ta = (2 * area[a]) / Math.max(1, peri[a]), tb = (2 * area[b]) / Math.max(1, peri[b]); if (Math.min(ta, tb) < 2.5) return -1 + 0.004 * (1 - e.len / Math.max(1, ta < tb ? peri[a] : peri[b])) * (1 + base / 100); return base * Math.pow(Math.min(area[a], area[b]) / total, 0.25); }; // a sliver under 2.5 px thick is the blend along an edge: it joins first (a cost under zero, before any level is cut), and joins the neighbour it runs along, not the one its mixed colour happens to match
  // a binary heap of [cost, a, b, ver a, ver b]; ties broken by ids so the order is fixed
  const heap = [], less = (p, q) => p[0] < q[0] || (p[0] === q[0] && (p[1] < q[1] || (p[1] === q[1] && p[2] < q[2])));
  const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (!less(it, heap[p])) break; heap[i] = heap[p]; i = p; } heap[i] = it; };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && less(heap[c + 1], heap[c])) c++; if (!less(heap[c], last)) break; heap[i] = heap[c]; i = c; } heap[i] = last; } return top; };
  for (let a = 0; a < n0; a++) for (const [b, e] of adj[a]) if (a < b) push([cost(a, b, e), a, b, 0, 0]);
  const merges = []; let alive = n0; const minCount = Math.min(...counts);
  while (alive > minCount && heap.length) {
    const [c, a, b, va, vb] = pop(); if (par[a] !== a || par[b] !== b || ver[a] !== va || ver[b] !== vb) continue;
    par[b] = a; area[a] += area[b]; for (let k = 0; k < 3; k++) col[a * 3 + k] += col[b * 3 + k]; ver[a]++; alive--; merges.push([a, b, c]);
    peri[a] += peri[b] - 2 * (adj[a].get(b)?.len ?? 0);
    adj[a].delete(b);
    for (const [n, e] of adj[b]) { if (n === a) continue; adj[n].delete(b); const e2 = adj[a].get(n); if (e2) { e2.len += e.len; e2.step += e.step; } else { adj[a].set(n, e); adj[n].set(a, e); } }
    adj[b].clear();
    for (const [n, e] of adj[a]) { const lo = Math.min(a, n), hi = Math.max(a, n); push([cost(lo, hi, e), lo, hi, ver[lo], ver[hi]]); }
  }
  // each level = the merge replayed down to its count; the slivers joined at the start are never regions of their own
  let pre = 0; while (pre < merges.length && merges[pre][2] < 0) pre++;
  const levels = counts.map((want, li) => {
    const p2 = new Int32Array(n0); for (let i = 0; i < n0; i++) p2[i] = i; const f2 = (a) => { while (p2[a] !== a) { p2[a] = p2[p2[a]]; a = p2[a]; } return a; };
    const stop = Math.max(pre, n0 - Math.min(n0, want)); for (let i = 0; i < Math.min(stop, merges.length); i++) p2[merges[i][1]] = merges[i][0];
    const label = new Int32Array(N).fill(-1), ids = new Map(); let count = 0;
    for (let q = 0; q < N; q++) { if (L0[q] < 0) continue; const r = f2(L0[q]); let l = ids.get(r); if (l === undefined) { l = count++; ids.set(r, l); } label[q] = l; }
    return { level: li + 1, count, label };
  });
  return { W, H, levels, fine: n0 - pre };
}
/**
 * Region records of every level with nested ids ("3", "3.2", "3.2.1": largest first), a polygon each (outer loop,
 * simplified to err px), tone, material guess, and a depth guess: order 0 = part of the body (touches other parts on
 * several sides or the silhouette), order n+1 = sits inside a region of order n (85% of its rim is one neighbour);
 * relief "recessed" when it is darker than what surrounds it, "raised" when lighter, "flush" otherwise.
 * tools: {loops(mask, w, h) -> outline loops, simplify(pts, eps)}.
 */
export function regionRecords(img, RL, tools, err = 1) {
  const { W, H } = RL, D = img.data, out = [], idOf = [];
  RL.levels.forEach((Lv, li) => {
    const n = Lv.count, st = Array.from({ length: n }, () => ({ n: 0, r: 0, g: 0, b: 0, l2: 0, l1: 0, x0: W, y0: H, x1: 0, y1: 0, sx: 0, sy: 0, rim: 0, sil: 0, nb: new Map(), parent: -1 }));
    const up = li > 0 ? RL.levels[li - 1].label : null;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const q = y * W + x, l = Lv.label[q]; if (l < 0) continue; const s = st[l], lm = lum(D[q * 4], D[q * 4 + 1], D[q * 4 + 2]);
      s.n++; s.r += D[q * 4]; s.g += D[q * 4 + 1]; s.b += D[q * 4 + 2]; s.l1 += lm; s.l2 += lm * lm; s.sx += x; s.sy += y; if (x < s.x0) s.x0 = x; if (x + 1 > s.x1) s.x1 = x + 1; if (y < s.y0) s.y0 = y; if (y + 1 > s.y1) s.y1 = y + 1;
      if (up && s.parent < 0) s.parent = up[q];
      for (const nq of [x < W - 1 ? q + 1 : -1, y < H - 1 ? q + W : -1, x > 0 ? q - 1 : -1, y > 0 ? q - W : -1]) { const m = nq < 0 ? -1 : Lv.label[nq]; if (m === l) continue; s.rim++; if (m < 0) s.sil++; else s.nb.set(m, (s.nb.get(m) ?? 0) + 1); }
    }
    const ord = st.map((s, i) => i).sort((a, b) => st[b].n - st[a].n || a - b), ids = new Array(n), seq = new Map();
    for (const i of ord) { const p = li > 0 ? idOf[li - 1][st[i].parent] : ''; const k = (seq.get(p) ?? 0) + 1; seq.set(p, k); ids[i] = p ? `${p}.${k}` : String(k); }
    idOf.push(ids);
    const order = new Int32Array(n).fill(-1), inside = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) { const s = st[i]; let bm = -1, bv = 0; for (const [m, v] of s.nb) if (v > bv) { bv = v; bm = m; } if (bm >= 0 && bv >= s.rim * 0.85 && st[bm].n > s.n) inside[i] = bm; }
    const ordOf = (i, d = 0) => (order[i] >= 0 ? order[i] : (order[i] = inside[i] < 0 || d > 8 ? 0 : ordOf(inside[i], d + 1) + 1));
    const tot = st.reduce((a, s) => a + s.n, 0);
    for (const i of ord) {
      const s = st[i], bw = s.x1 - s.x0, bh = s.y1 - s.y0, sub = new Uint8Array(bw * bh);
      for (let y = s.y0; y < s.y1; y++) for (let x = s.x0; x < s.x1; x++) if (Lv.label[y * W + x] === i) sub[(y - s.y0) * bw + x - s.x0] = 1;
      const lp = tools.loops(sub, bw, bh)[0], pts = lp ? tools.simplify(lp.pts, err).map(([x, y]) => [x + s.x0, y + s.y0]) : [];
      const sd = Math.sqrt(Math.max(0, s.l2 / s.n - (s.l1 / s.n) ** 2)), t = toneOf(s.r / s.n, s.g / s.n, s.b / s.n, sd), o = ordOf(i);
      let relief = 'flush'; if (inside[i] >= 0) { const p = st[inside[i]], pl = p.l1 / p.n, dl = s.l1 / s.n - pl; relief = dl < -Math.max(8, 0.12 * pl) ? 'recessed' : dl > Math.max(8, 0.12 * pl) ? 'raised' : 'flush'; }
      out.push({ id: ids[i], level: li + 1, ...(li > 0 ? { parent: idOf[li - 1][s.parent] } : {}), area_px: s.n, share: r3(s.n / tot), box: [s.x0, s.y0, s.x1, s.y1], centre: [Math.round(s.sx / s.n), Math.round(s.sy / s.n)], pts, tone: t.tone, colour: t.hex, guess: t.guess, order: o, relief, ...(inside[i] >= 0 ? { inside: ids[inside[i]] } : {}), on_silhouette: s.sil > s.rim * 0.05, index: i });
    }
  });
  return out;
}

// ---------- lettering: does the picture read mirrored? ----------
/**
 * Lettering found by its strokes (rows of four or more small marks of one height), each mark voted by where its
 * upright stroke stands: left in most Latin capitals and digits (B D E F K L P R ..), right when the picture is
 * mirrored. -> {glyphs, left, right, lines, reads:"normal"|"mirrored"|"unclear"|"none"}.
 */
export function lettering(img, M = null) {
  const W = img.width, H = img.height, N = W * H, D = img.data, L = new Float32Array(N), I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let a = 0; for (let x = 0; x < W; x++) { const q = y * W + x; L[q] = lum(D[q * 4], D[q * 4 + 1], D[q * 4 + 2]); a += L[q]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + a; } }
  const R = 9, mean = (x, y) => { const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1); return (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0)); };
  let left = 0, right = 0, glyphs = 0, lines = 0;
  for (const pol of [1, -1]) {
    const ink = new Uint8Array(N); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (M && !M[q]) continue; if ((L[q] - mean(x, y)) * pol > 16) ink[q] = 1; }
    const cc = comps(ink, W, H), bx = cc.sizes.map(() => [W, H, 0, 0]);
    for (let q = 0; q < N; q++) { const l = cc.label[q]; if (l < 0) continue; const b = bx[l], x = q % W, y = (q / W) | 0; if (x < b[0]) b[0] = x; if (x + 1 > b[2]) b[2] = x + 1; if (y < b[1]) b[1] = y; if (y + 1 > b[3]) b[3] = y + 1; }
    const G = []; bx.forEach((b, i) => { const w = b[2] - b[0], h = b[3] - b[1]; if (h >= 7 && h <= Math.max(48, H * 0.12) && w >= 2 && w <= h * 1.6 && cc.sizes[i] >= 0.15 * w * h) G.push({ i, b, w, h, cy: (b[1] + b[3]) / 2 }); });
    G.sort((p, q) => p.b[0] - q.b[0]);
    const rows = [];
    for (const g of G) { let row = null; for (const r of rows) { const l = r[r.length - 1]; if (Math.abs(g.cy - l.cy) < 0.35 * l.h && g.h > l.h * 0.7 && g.h < l.h * 1.4 && g.b[0] - l.b[2] < 1.5 * l.h && g.b[0] >= l.b[2] - 1) { row = r; break; } } if (row) row.push(g); else rows.push([g]); }
    for (const r of rows) { if (r.length < 4) continue; lines++;
      for (const g of r) { glyphs++; if (g.w < g.h * 0.3) continue; const colInk = new Int32Array(g.w); for (let y = g.b[1]; y < g.b[3]; y++) for (let x = g.b[0]; x < g.b[2]; x++) if (cc.label[y * W + x] === g.i) colInk[x - g.b[0]]++;
        let sl = false, sr = false; for (let x = 0; x < g.w; x++) if (colInk[x] >= 0.8 * g.h) { if (x < g.w * 0.3) sl = true; else if (x >= g.w * 0.7) sr = true; }
        if (sl && !sr) left++; else if (sr && !sl) right++; } }
  }
  const reads = !lines ? 'none' : left + right < 4 ? 'unclear' : right >= 2 * left && right - left >= 3 ? 'mirrored' : left >= 2 * right && left - right >= 3 ? 'normal' : 'unclear';
  return { glyphs, left, right, lines, reads };
}
