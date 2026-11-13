// HUD PNG renderer: an anti-aliased vector rasterizer (no dependencies) for the runtime's display list.
// Fills use exact horizontal coverage x 16 sub-scanlines (nonzero / even-odd); strokes are expanded to
// polygons (miter / bevel / round joins, butt / square / round caps); glow is a blurred coverage mask.
import { buildHud } from './runtime/build.js';
import { strokeLoops, homography, inv3, sliceCoord } from './runtime/fx.js';

const SS = 16;

export { strokeLoops };

/** Coverage mask {x0, y0, w, h, a: Float32Array(w * h)} of polygon loops inside the pixel box [bx0, by0, bx1, by1). */
export function coverage(loops, rule, bounds) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of loops) for (const [x, y] of l) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (!(minX <= maxX)) return null;
  const x0 = Math.max(bounds[0], Math.floor(minX)), y0 = Math.max(bounds[1], Math.floor(minY)), x1 = Math.min(bounds[2], Math.ceil(maxX)), y1 = Math.min(bounds[3], Math.ceil(maxY));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, h = y1 - y0, a = new Float32Array(w * h);
  const edges = [];
  for (const l of loops) for (let i = 0; i < l.length; i++) {
    const p = l[i], q = l[(i + 1) % l.length];
    if (p[1] === q[1]) continue;
    const up = p[1] < q[1], A = up ? p : q, B = up ? q : p;
    if (B[1] <= y0 || A[1] >= y1) continue;
    edges.push({ y0: A[1], y1: B[1], x0: A[0], k: (B[0] - A[0]) / (B[1] - A[1]), d: up ? 1 : -1 });
  }
  edges.sort((p, q) => p.y0 - q.y0);
  const cov = new Float32Array(w + 2), delta = new Float32Array(w + 2), wt = 1 / SS, evenodd = rule === 'evenodd';
  let ei = 0, active = [];
  const xs = [];
  for (let y = 0; y < h; y++) {
    cov.fill(0); delta.fill(0);
    let any = false;
    for (let s = 0; s < SS; s++) {
      const sy = y0 + y + (s + 0.5) * wt;
      while (ei < edges.length && edges[ei].y0 <= sy) active.push(edges[ei++]);
      if (active.length) { let j = 0; for (let i = 0; i < active.length; i++) if (active[i].y1 > sy) active[j++] = active[i]; active.length = j; }
      if (!active.length) continue;
      xs.length = 0;
      for (const e of active) xs.push([e.x0 + (sy - e.y0) * e.k, e.d]);
      xs.sort((p, q) => p[0] - q[0]);
      let wind = 0;
      for (let i = 0; i + 1 < xs.length; i++) {
        wind = evenodd ? (wind ? 0 : 1) : wind + xs[i][1];
        if (!wind) continue;
        const xa = Math.max(xs[i][0] - x0, 0), xb = Math.min(xs[i + 1][0] - x0, w);
        if (xb <= xa) continue;
        any = true;
        const ia = Math.floor(xa), ib = Math.floor(xb);
        if (ia === ib) cov[ia] += (xb - xa) * wt;
        else { cov[ia] += (ia + 1 - xa) * wt; cov[ib] += (xb - ib) * wt; delta[ia + 1] += wt; delta[ib] -= wt; }
      }
    }
    if (!any) continue;
    let run = 0;
    for (let i = 0; i < w; i++) { run += delta[i]; const v = cov[i] + run; a[y * w + i] = v > 1 ? 1 : v < 0 ? 0 : v; }
  }
  return { x0, y0, w, h, a };
}

function boxBlur(a, w, h, r) {
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) { let s = 0; const o = y * w; for (let x = -r; x <= r; x++) s += a[o + Math.min(w - 1, Math.max(0, x))]; for (let x = 0; x < w; x++) { t[o + x] = s / n; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[Math.min(h - 1, Math.max(0, y)) * w + x]; for (let y = 0; y < h; y++) { a[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; } }
}
const blur = (a, w, h, sigma) => { const r = Math.max(1, Math.round(Math.sqrt(sigma * sigma + 0.25) * 0.9)); for (let i = 0; i < 3; i++) boxBlur(a, w, h, r); };

/** Raster surface: premultiplied float RGBA. */
class Surface {
  constructor(w, h) { this.w = w; this.h = h; this.buf = new Float32Array(w * h * 4); }
  /** Composite coverage mask with colour c = [r, g, b, a] (or a vertical gradient) over the surface. */
  paint(m, c, grad, gain = 1) {
    const { buf, w } = this;
    for (let y = 0; y < m.h; y++) {
      let cr = c[0], cg = c[1], cb = c[2], ca = c[3];
      if (grad) { const t = Math.min(1, Math.max(0, (m.y0 + y + 0.5 - grad.y0) / (grad.y1 - grad.y0 || 1))); cr = grad.c0[0] + (grad.c1[0] - grad.c0[0]) * t; cg = grad.c0[1] + (grad.c1[1] - grad.c0[1]) * t; cb = grad.c0[2] + (grad.c1[2] - grad.c0[2]) * t; ca = grad.c0[3] + (grad.c1[3] - grad.c0[3]) * t; }
      cr /= 255; cg /= 255; cb /= 255;
      for (let x = 0; x < m.w; x++) {
        const cv = m.a[y * m.w + x]; if (cv <= 0) continue;
        const sa = Math.min(1, cv * ca * gain), o = ((m.y0 + y) * w + m.x0 + x) * 4, k = 1 - sa;
        buf[o] = cr * sa + buf[o] * k; buf[o + 1] = cg * sa + buf[o + 1] * k; buf[o + 2] = cb * sa + buf[o + 2] * k; buf[o + 3] = sa + buf[o + 3] * k;
      }
    }
  }
  toRGBA() {
    const out = new Uint8ClampedArray(this.w * this.h * 4), b = this.buf;
    for (let i = 0; i < b.length; i += 4) { const a = b[i + 3]; if (a <= 0) continue; out[i] = (b[i] / a) * 255; out[i + 1] = (b[i + 1] / a) * 255; out[i + 2] = (b[i + 2] / a) * 255; out[i + 3] = a * 255; /* (a Uint8ClampedArray rounds) */ }
    return out;
  }
}

/** Nearest-lookup bilinear cover-fit of an RGBA image into dw x dh. */
export function coverFit(img, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4), k = Math.max(dw / img.width, dh / img.height), sw = dw / k, sh = dh / k, ox = (img.width - sw) / 2, oy = (img.height - sh) / 2;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const sx = Math.min(img.width - 1.001, Math.max(0, ox + (x + 0.5) / k - 0.5)), sy = Math.min(img.height - 1.001, Math.max(0, oy + (y + 0.5) / k - 0.5));
    const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy, o = (y * dw + x) * 4;
    for (let c = 0; c < 4; c++) {
      const p = (xx, yy) => img.data[(yy * img.width + xx) * 4 + c];
      out[o + c] = p(ix, iy) * (1 - fx) * (1 - fy) + p(ix + 1, iy) * fx * (1 - fy) + p(ix, iy + 1) * (1 - fx) * fy + p(ix + 1, iy + 1) * fx * fy;
    }
  }
  return out;
}

/** Neutral preview backdrop: a soft sky-to-ground gradient (not a scene). */
export function gradientBackdrop(w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) { const t = y / (h - 1), hz = 0.55; const c = t < hz ? [118 - 24 * (t / hz), 134 - 22 * (t / hz), 148 - 20 * (t / hz)] : [64 - 30 * ((t - hz) / (1 - hz)), 70 - 30 * ((t - hz) / (1 - hz)), 76 - 30 * ((t - hz) / (1 - hz))]; for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255; } }
  return out;
}

/**
 * Rasterize a display list. opts: {background: RGBA Uint8 (w*h*4) | null, images: {src: {width, height, data}}}.
 * Returns RGBA bytes (straight alpha), transparent where nothing is drawn and no background is given.
 */
export function rasterize(dl, W, H, { background = null, images = {} } = {}) {
  const S = new Surface(W, H);
  if (background) for (let i = 0; i < background.length; i += 4) { const a = background[i + 3] / 255; S.buf[i] = (background[i] / 255) * a; S.buf[i + 1] = (background[i + 1] / 255) * a; S.buf[i + 2] = (background[i + 2] / 255) * a; S.buf[i + 3] = a; }
  const lim = [0, 0, W, H];
  const loopsOf = (p) => (p.t === 'fill' ? p.loops : p.paths.flatMap((q) => strokeLoops(q, p.w, p.join, p.cap)));
  const maskOf = (p) => { const b = p.clip ? [Math.max(0, Math.round(p.clip[0])), Math.max(0, Math.round(p.clip[1])), Math.min(W, Math.round(p.clip[2])), Math.min(H, Math.round(p.clip[3]))] : lim; return coverage(loopsOf(p), p.t === 'fill' ? p.rule || 'nonzero' : 'nonzero', b); };
  let i = 0;
  while (i < dl.length) {
    const p = dl[i];
    if (p.t === 'image') { if (p.quad) drawQuad(S, images[p.src] && coverFit(images[p.src], Math.max(1, Math.round(p.w)), Math.max(1, Math.round(p.h))), Math.max(1, Math.round(p.w)), Math.max(1, Math.round(p.h)), p.quad, 1); else drawImage(S, p, images[p.src]); i++; continue; }
    if (p.t === 'backdrop') { const m = coverage(p.loops, 'nonzero', lim); if (m) blurBehind(S, m, p.r); i++; continue; }
    if (p.t === 'slice') { drawSlice(S, p, images[p.src]); i++; continue; }
    if (p.t !== 'fill' && p.t !== 'stroke') { i++; continue; }
    if (p.glow) { // one glow pass for the run of prims that share this glow and colour
      let j = i; const masks = [];
      while (j < dl.length && dl[j].glow && dl[j].glow.r === p.glow.r && dl[j].c.join() === p.c.join() && (dl[j].t === 'fill' || dl[j].t === 'stroke')) { masks.push(maskOf(dl[j])); j++; }
      glowPass(S, masks.filter(Boolean), p, W, H);
      for (let k = i; k < j; k++) { const m = masks[k - i]; if (m) S.paint(m, dl[k].c, dl[k].grad); }
      i = j; continue;
    }
    const m = maskOf(p);
    if (m) S.paint(m, p.c, p.grad);
    i++;
  }
  return S.toRGBA();
}

function glowPass(S, masks, p, W, H) {
  if (!masks.length) return;
  const r = p.glow.r, pad = Math.ceil(r * 2.5) + 2;
  const x0 = Math.max(0, Math.min(...masks.map((m) => m.x0)) - pad), y0 = Math.max(0, Math.min(...masks.map((m) => m.y0)) - pad);
  const x1 = Math.min(W, Math.max(...masks.map((m) => m.x0 + m.w)) + pad), y1 = Math.min(H, Math.max(...masks.map((m) => m.y0 + m.h)) + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0 || w * h > 4e6) return;
  const a = new Float32Array(w * h);
  for (const m of masks) for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { const v = m.a[y * m.w + x]; if (v > 0) { const o = (m.y0 + y - y0) * w + m.x0 + x - x0; if (v > a[o]) a[o] = v; } }
  blur(a, w, h, r / 2);
  S.paint({ x0, y0, w, h, a }, [p.c[0], p.c[1], p.c[2], p.c[3] * p.glow.a], null, 2.4);
}

/** Z2 (U4) blur-behind: the surface under mask m is replaced by its blur (3 box passes, about a Gaussian of sigma = r / 2). */
function blurBehind(S, m, r) {
  const rad = Math.max(1, Math.round(Math.sqrt((r / 2) * (r / 2) + 0.25) * 0.9)), pad = rad * 3 + 1;
  const x0 = Math.max(0, m.x0 - pad), y0 = Math.max(0, m.y0 - pad), x1 = Math.min(S.w, m.x0 + m.w + pad), y1 = Math.min(S.h, m.y0 + m.h + pad), w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  const ch = [0, 1, 2, 3].map(() => new Float32Array(w * h));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = ((y0 + y) * S.w + x0 + x) * 4; for (let c = 0; c < 4; c++) ch[c][y * w + x] = S.buf[o + c]; }
  for (const a of ch) for (let i = 0; i < 3; i++) boxBlur(a, w, h, rad);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const cv = m.a[y * m.w + x]; if (cv <= 0) continue;
    const o = ((m.y0 + y) * S.w + m.x0 + x) * 4, i = (m.y0 + y - y0) * w + (m.x0 + x - x0);
    for (let c = 0; c < 4; c++) S.buf[o + c] += (ch[c][i] - S.buf[o + c]) * cv;
  }
}

/** Bilinear sample of a straight-alpha RGBA image at (u, v) px -> premultiplied [r, g, b, a] 0-1 into out. */
function sampleInto(img, w, h, u, v, out) {
  const sx = Math.min(w - 1, Math.max(0, u - 0.5)), sy = Math.min(h - 1, Math.max(0, v - 0.5)), ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy, ix1 = Math.min(w - 1, ix + 1), iy1 = Math.min(h - 1, iy + 1);
  let r = 0, g = 0, b = 0, al = 0;
  for (let n = 0; n < 4; n++) {
    const k = (n & 1 ? fx : 1 - fx) * (n & 2 ? fy : 1 - fy);
    if (k <= 0) continue;
    const o = ((n & 2 ? iy1 : iy) * w + (n & 1 ? ix1 : ix)) * 4, a = (img[o + 3] / 255) * k;
    r += (img[o] / 255) * a; g += (img[o + 1] / 255) * a; b += (img[o + 2] / 255) * a; al += a;
  }
  out[0] = r; out[1] = g; out[2] = b; out[3] = al;
}
/** Draw a w x h RGBA image into a projected quad (corner order tl, tr, br, bl), 3 x 3 samples per pixel. */
function drawQuad(S, px, w, h, quad, alpha) {
  if (!px) return;
  const inv = inv3(homography(quad)), xs = quad.map((p) => p[0]), ys = quad.map((p) => p[1]);
  const X0 = Math.max(0, Math.floor(Math.min(...xs))), Y0 = Math.max(0, Math.floor(Math.min(...ys))), X1 = Math.min(S.w, Math.ceil(Math.max(...xs))), Y1 = Math.min(S.h, Math.ceil(Math.max(...ys)));
  const acc = [0, 0, 0, 0], t = [0, 0, 0, 0], N = 3;
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
    acc[0] = acc[1] = acc[2] = acc[3] = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const qx = x + (i + 0.5) / N, qy = y + (j + 0.5) / N, d = inv[6] * qx + inv[7] * qy + inv[8];
      if (d <= 1e-9) continue;
      const u = (inv[0] * qx + inv[1] * qy + inv[2]) / d, v = (inv[3] * qx + inv[4] * qy + inv[5]) / d;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      sampleInto(px, w, h, u * w, v * h, t);
      acc[0] += t[0]; acc[1] += t[1]; acc[2] += t[2]; acc[3] += t[3];
    }
    const sa = (acc[3] / (N * N)) * alpha; if (sa <= 0) continue;
    const o = (y * S.w + x) * 4, k = 1 - sa, g = alpha / (N * N);
    S.buf[o] = acc[0] * g + S.buf[o] * k; S.buf[o + 1] = acc[1] * g + S.buf[o + 1] * k; S.buf[o + 2] = acc[2] * g + S.buf[o + 2] * k; S.buf[o + 3] = sa + S.buf[o + 3] * k;
  }
}
/** Nine-slice an image into w x h px (straight RGBA): corners kept at scale k, edges and middle stretched or tiled. */
export function nineSlice(img, w, h, insets, k = 1, tile = false, center = true) {
  const out = new Uint8ClampedArray(w * h * 4), [it, ir, ib, il] = insets, t = [0, 0, 0, 0];
  const da = Math.min(il * k, w / 2), db = Math.min(ir * k, w / 2), dt = Math.min(it * k, h / 2), dbt = Math.min(ib * k, h / 2);
  // a sample stays inside its own slice (corner, edge or middle), so a corner never bleeds into the stretched part
  const inSlice = (u, d, D, L, a, b, dA, dB) => { const lo = d < dA ? 0 : d >= D - dB ? L - b : a, hi = d < dA ? a : d >= D - dB ? L : L - b; return hi - lo < 1 ? (lo + hi) / 2 : Math.min(hi - 0.5, Math.max(lo + 0.5, u)); };
  for (let y = 0; y < h; y++) {
    const v = inSlice(sliceCoord(y + 0.5, h, img.height, it, ib, k, tile), y + 0.5, h, img.height, it, ib, dt, dbt), midY = y + 0.5 >= dt && y + 0.5 < h - dbt;
    for (let x = 0; x < w; x++) {
      if (!center && midY && x + 0.5 >= da && x + 0.5 < w - db) continue;
      sampleInto(img.data, img.width, img.height, inSlice(sliceCoord(x + 0.5, w, img.width, il, ir, k, tile), x + 0.5, w, img.width, il, ir, da, db), v, t);
      if (t[3] <= 0) continue;
      const o = (y * w + x) * 4;
      out[o] = (t[0] / t[3]) * 255; out[o + 1] = (t[1] / t[3]) * 255; out[o + 2] = (t[2] / t[3]) * 255; out[o + 3] = t[3] * 255;
    }
  }
  return out;
}
function drawSlice(S, p, img) {
  if (!img) return;
  const w = Math.max(1, Math.round(p.w)), h = Math.max(1, Math.round(p.h));
  const px = nineSlice(img, w, h, p.insets, p.k, p.tile, p.center);
  const x0 = Math.round(p.x), y0 = Math.round(p.y);
  if (p.quad) { drawQuad(S, px, w, h, p.quad, p.a ?? 1); return; }
  const al = p.a ?? 1;
  for (let y = Math.max(0, y0); y < Math.min(S.h, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(S.w, x0 + w); x++) {
    const q = ((y - y0) * w + (x - x0)) * 4, sa = (px[q + 3] / 255) * al; if (sa <= 0) continue;
    const o = (y * S.w + x) * 4, k = 1 - sa;
    S.buf[o] = (px[q] / 255) * sa + S.buf[o] * k; S.buf[o + 1] = (px[q + 1] / 255) * sa + S.buf[o + 1] * k; S.buf[o + 2] = (px[q + 2] / 255) * sa + S.buf[o + 2] * k; S.buf[o + 3] = sa + S.buf[o + 3] * k;
  }
}

function drawImage(S, p, img) {
  if (!img) return;
  const x0 = Math.round(p.x), y0 = Math.round(p.y), w = Math.round(p.w), h = Math.round(p.h);
  if (w <= 0 || h <= 0) return;
  const px = coverFit(img, w, h);
  const X0 = Math.max(0, x0), Y0 = Math.max(0, y0), X1 = Math.min(S.w, x0 + w), Y1 = Math.min(S.h, y0 + h);
  for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
    const s = ((y - y0) * w + (x - x0)) * 4, sa = px[s + 3] / 255, o = (y * S.w + x) * 4, k = 1 - sa;
    S.buf[o] = (px[s] / 255) * sa + S.buf[o] * k; S.buf[o + 1] = (px[s + 1] / 255) * sa + S.buf[o + 1] * k; S.buf[o + 2] = (px[s + 2] / 255) * sa + S.buf[o + 2] * k; S.buf[o + 3] = sa + S.buf[o + 3] * k;
  }
}

/** Build + rasterize a HUD document. opts as buildHud plus {background, images}. Returns {width, height, rgba, report, layout, dl}. */
export function renderHud(doc, opts = {}) {
  const r = buildHud(doc, { ...opts, cssFonts: false });
  const rgba = rasterize(r.dl, r.W, r.H, { background: opts.background, images: opts.images });
  return { width: r.W, height: r.H, rgba, report: r.report, layout: r.layout, dl: r.dl, nd: r.nd, data: r.data };
}

/** Box-filter downscale (premultiplied) so a reply image stays small. */
export function downscale(rgba, w, h, maxW) {
  if (w <= maxW) return { width: w, height: h, data: rgba };
  const f = w / maxW, nw = maxW, nh = Math.max(1, Math.round(h / f)), out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const xa = Math.floor(x * f), xb = Math.max(xa + 1, Math.floor((x + 1) * f)), ya = Math.floor(y * f), yb = Math.max(ya + 1, Math.floor((y + 1) * f));
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let yy = ya; yy < Math.min(h, yb); yy++) for (let xx = xa; xx < Math.min(w, xb); xx++) { const o = (yy * w + xx) * 4, al = rgba[o + 3]; r += rgba[o] * al; g += rgba[o + 1] * al; b += rgba[o + 2] * al; a += al; n++; }
    const o = (y * nw + x) * 4;
    if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a / n; }
  }
  return { width: nw, height: nh, data: out };
}
