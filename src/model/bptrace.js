// from_image robustness (W3d): find an object on a difficult backdrop (a dark object on a dark, vignetted or
// graded studio backdrop) and say when a trace cannot be trusted.
// - segmentObject: the backdrop is modelled as a smooth colour field (a quadratic surface per channel, fitted to
//   the pixels outside the user's box, or to the image border), so a vignette or gradient is not read as the
//   object; solid = the pixels that differ from that field by more than the tolerance, or that sit on a strong
//   colour edge, inside the box; the connected region holding the seed point (or the largest one) is kept and
//   its pinholes filled.
// - traceReport: the trace is unreliable when the kept region runs along the box or image border (merged with
//   the backdrop), fills nearly the whole box (a blob), is tiny, or barely differs from the backdrop at its rim.
// Perspective photos stay out of scope: the trace is a silhouette in the image plane, not an orthographic view.

const luma = (d, o) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
/** Solve the 6x6 normal equations (Gauss-Jordan). */
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]));
}
/** A quadratic colour field fitted to the sample pixels (x, y in 0..1). -> (x, y) => [r, g, b]. */
function fitField(img, samples) {
  const { width: W, height: H, data } = img;
  const basis = (x, y) => [1, x, y, x * x, x * y, y * y];
  const A = Array.from({ length: 6 }, () => new Array(6).fill(0)), B = [0, 1, 2].map(() => new Array(6).fill(0));
  for (const i of samples) {
    const x = (i % W) / W, y = Math.floor(i / W) / H, f = basis(x, y);
    for (let a = 0; a < 6; a++) { for (let b = 0; b < 6; b++) A[a][b] += f[a] * f[b]; for (let c = 0; c < 3; c++) B[c][a] += f[a] * data[i * 4 + c]; }
  }
  for (let a = 0; a < 6; a++) A[a][a] += 1e-6;
  const C = B.map((b) => solve(A, b));
  return (x, y) => { const f = basis(x / W, y / H); return C.map((c) => c.reduce((s, v, k) => s + v * f[k], 0)); };
}
/**
 * The object's mask: box [x0, y0, x1, y1] px (the object is inside; the backdrop is outside, default: a 4 % border),
 * seed [x, y] px (a point on the object), tolerance (colour distance from the backdrop field, default 30),
 * edge (gradient magnitude that counts as an outline, default 60; 0 = off). -> {mask, box, field}
 */
export function segmentObject(img, { box, seed, tolerance = 30, edge = 60 } = {}) {
  const { width: W, height: H, data } = img;
  const m = Math.max(2, Math.round(Math.min(W, H) * 0.04));
  const bx = box ? box.map((v) => Math.round(v)) : [m, m, W - m, H - m];
  const [x0, y0, x1, y1] = [Math.max(0, bx[0]), Math.max(0, bx[1]), Math.min(W, bx[2]), Math.min(H, bx[3])];
  if (!(x1 - x0 >= 4 && y1 - y0 >= 4)) throw new Error('from_image box must be [x0, y0, x1, y1] pixels around the object (at least 4 px each way)');
  // backdrop samples: outside the box (every 3rd pixel), else a ring just inside the image border
  const samples = [];
  for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) if (x < x0 || x >= x1 || y < y0 || y >= y1) samples.push(y * W + x);
  if (samples.length < 12) throw new Error('from_image: no backdrop left outside the box; make the box smaller than the image');
  const field = fitField(img, samples);
  const mask = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = (y * W + x) * 4, f = field(x, y);
    const d = Math.abs(data[o] - f[0]) + Math.abs(data[o + 1] - f[1]) + Math.abs(data[o + 2] - f[2]);
    let g = 0;
    if (edge > 0 && x > 0 && y > 0 && x < W - 1 && y < H - 1) { // Sobel on luma
      const L = (dx, dy) => luma(data, ((y + dy) * W + x + dx) * 4);
      const gx = L(1, -1) + 2 * L(1, 0) + L(1, 1) - L(-1, -1) - 2 * L(-1, 0) - L(-1, 1), gy = L(-1, 1) + 2 * L(0, 1) + L(1, 1) - L(-1, -1) - 2 * L(0, -1) - L(1, -1);
      g = Math.hypot(gx, gy) / 4;
    }
    mask[y * W + x] = d > tolerance || (edge > 0 && g > edge) ? 1 : 0;
  }
  // keep the region holding the seed (or the largest), 4-connected
  const lab = new Int32Array(W * H).fill(-1), sizes = [];
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] || lab[i] >= 0) continue;
    const id = sizes.length, st = [i]; lab[i] = id; let n = 0;
    while (st.length) { const j = st.pop(); n++; const x = j % W, y = (j - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const k = Y * W + X; if (mask[k] && lab[k] < 0) { lab[k] = id; st.push(k); } } }
    sizes.push(n);
  }
  let keep = -1;
  if (seed) {
    const sx = Math.round(seed[0]), sy = Math.round(seed[1]);
    let best = Infinity; // the region at the seed, or the nearest one to it
    for (let r = 0; r < 40 && keep < 0; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const X = sx + dx, Y = sy + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const l = lab[Y * W + X]; if (l >= 0 && dx * dx + dy * dy < best) { best = dx * dx + dy * dy; keep = l; } }
  }
  if (keep < 0) sizes.forEach((n, i) => { if (keep < 0 || n > sizes[keep]) keep = i; });
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (lab[i] === keep && keep >= 0) out[i] = 1;
  // fill pinholes (highlights, dark details) that do not reach the box border
  const seen = new Uint8Array(W * H), st = [];
  for (let x = x0; x < x1; x++) for (const y of [y0, y1 - 1]) { const k = y * W + x; if (!out[k]) { seen[k] = 1; st.push(k); } }
  for (let y = y0; y < y1; y++) for (const x of [x0, x1 - 1]) { const k = y * W + x; if (!out[k] && !seen[k]) { seen[k] = 1; st.push(k); } }
  while (st.length) { const j = st.pop(), x = j % W, y = (j - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < x0 || Y < y0 || X >= x1 || Y >= y1) continue; const k = Y * W + X; if (!out[k] && !seen[k]) { seen[k] = 1; st.push(k); } } }
  const small = Math.max(16, 0.002 * (x1 - x0) * (y1 - y0)); // pinholes only: a real window stays a hole
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const k0 = y * W + x;
    if (out[k0] || seen[k0]) continue;
    const comp = [k0], q = [k0]; seen[k0] = 1;
    while (q.length) { const j = q.pop(), X0 = j % W, Y0 = (j - X0) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = X0 + dx, Y = Y0 + dy; if (X < x0 || Y < y0 || X >= x1 || Y >= y1) continue; const k = Y * W + X; if (!out[k] && !seen[k]) { seen[k] = 1; q.push(k); comp.push(k); } } }
    if (comp.length < small) for (const k of comp) out[k] = 1;
  }
  return { mask: out, box: [x0, y0, x1, y1], field };
}
/**
 * How far a trace can be trusted: {reliable, solid (fraction of the box), border (fraction of the box rim that is
 * solid), contrast (mean colour distance from the backdrop just inside the outline), why:[..]}.
 */
export function traceReport(img, mask, box, field = null) {
  const { width: W, data } = img, [x0, y0, x1, y1] = box;
  let solid = 0, rim = 0, rimSolid = 0, cs = 0, cn = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const k = y * W + x;
    if (mask[k]) solid++;
    if (x === x0 || y === y0 || x === x1 - 1 || y === y1 - 1) { rim++; if (mask[k]) rimSolid++; }
    if (field && mask[k] && (x > x0 && !mask[k - 1] || x < x1 - 1 && !mask[k + 1] || y > y0 && !mask[k - W] || y < y1 - 1 && !mask[k + W])) {
      const f = field(x, y), o = k * 4; cs += Math.abs(data[o] - f[0]) + Math.abs(data[o + 1] - f[1]) + Math.abs(data[o + 2] - f[2]); cn++;
    }
  }
  const area = (x1 - x0) * (y1 - y0), r = { solid: +(solid / area).toFixed(3), border: +(rimSolid / (rim || 1)).toFixed(3), ...(cn ? { contrast: Math.round(cs / cn) } : {}) };
  const why = [];
  if (r.border > 0.25) why.push(`the outline runs along ${Math.round(r.border * 100)} % of the box / image border (merged with the backdrop): give box:[x0,y0,x1,y1] a margin round the object, or raise tolerance`);
  if (r.solid > 0.92) why.push('the object fills the whole box (a blob): raise tolerance, give a seed:[x,y] on the object, or crop the photo');
  if (r.solid < 0.01) why.push('almost nothing found: lower tolerance (or threshold), or give seed:[x,y] on the object');
  if (r.contrast !== undefined && r.contrast < 25) why.push(`weak contrast at the outline (${r.contrast}): the edge is a guess; trace a cleaner side photo or draw the outline by hand`);
  return { reliable: !why.length, ...r, why };
}
