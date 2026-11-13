// Whole-image pixel operations on straight-alpha RGBA images {width, height, data} and on Float32Array masks:
// resampling (nearest, bilinear, cover fit, box-filter downscale), crop, pad, compose (alpha over), separable box
// blur of a mask, and the chamfer distance from a mask's inside to its edge. Pure; no scene knowledge.

/** @typedef {{width: number, height: number, data: Uint8ClampedArray}} Image straight-alpha RGBA, 8 bits */

/**
 * A blank image filled with one colour (default transparent).
 * @param {number} width
 * @param {number} height
 * @param {[number, number, number, number]} [rgba]
 * @returns {Image}
 */
export function blankImage(width, height, rgba = [0, 0, 0, 0]) {
  const data = new Uint8ClampedArray(width * height * 4);
  if (rgba.some((v) => v)) for (let i = 0; i < data.length; i += 4) { data[i] = rgba[0]; data[i + 1] = rgba[1]; data[i + 2] = rgba[2]; data[i + 3] = rgba[3]; }
  return { width, height, data };
}

/**
 * Resample to w x h by nearest pixel centre (hard edges kept, for pixel art and masks).
 * @param {Image} img
 * @returns {Image}
 */
export function resampleNearest(img, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / w)), s = (sy * img.width + sx) * 4, d = (y * w + x) * 4;
      out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = img.data[s + 3];
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Resample to w x h, bilinear on premultiplied colour (transparent pixels do not darken edges). Best for
 * enlarging or mild shrinking; for strong shrinking use downscale (box filter).
 * @param {Image} img
 * @returns {Image}
 */
export function resampleBilinear(img, w, h) {
  const out = new Uint8ClampedArray(w * h * 4), W = img.width, H = img.height, s = img.data;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(H - 1, Math.max(0, ((y + 0.5) * H) / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(H - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(W - 1, Math.max(0, ((x + 0.5) * W) / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(W - 1, x0 + 1), tx = fx - x0;
      let r = 0, g = 0, b = 0, a = 0;
      for (let n = 0; n < 4; n++) {
        const k = (n & 1 ? tx : 1 - tx) * (n & 2 ? ty : 1 - ty);
        if (k <= 0) continue;
        const o = ((n & 2 ? y1 : y0) * W + (n & 1 ? x1 : x0)) * 4, al = s[o + 3] * k;
        r += s[o] * al; g += s[o + 1] * al; b += s[o + 2] * al; a += al;
      }
      const d = (y * w + x) * 4;
      if (a > 0) { out[d] = r / a; out[d + 1] = g / a; out[d + 2] = b / a; out[d + 3] = a; }
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Scale an image to cover dw x dh (crop the overflow, centred), bilinear. Returns the RGBA bytes only.
 * @param {Image} img
 * @returns {Uint8ClampedArray}
 */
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

/**
 * Box-filter downscale (alpha weighted) to at most maxW wide; an image already that small is returned as is.
 * @param {Uint8ClampedArray} rgba
 * @returns {Image}
 */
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

/**
 * The part of an image inside [x, y, w, h]; pixels outside the source are transparent.
 * @param {Image} img
 * @returns {Image}
 */
export function crop(img, x, y, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    const sy = y + j; if (sy < 0 || sy >= img.height) continue;
    const a = Math.max(0, -x), b = Math.min(w, img.width - x);
    if (b > a) out.set(img.data.subarray((sy * img.width + x + a) * 4, (sy * img.width + x + b) * 4), (j * w + a) * 4);
  }
  return { width: w, height: h, data: out };
}

/**
 * Grow an image by margins (px) filled with one colour (default transparent).
 * @param {Image} img
 * @param {{top?: number, right?: number, bottom?: number, left?: number} | number} m
 * @param {[number, number, number, number]} [rgba]
 * @returns {Image}
 */
export function pad(img, m, rgba = [0, 0, 0, 0]) {
  const t = typeof m === 'number' ? m : m.top ?? 0, r = typeof m === 'number' ? m : m.right ?? 0, b = typeof m === 'number' ? m : m.bottom ?? 0, l = typeof m === 'number' ? m : m.left ?? 0;
  const out = blankImage(img.width + l + r, img.height + t + b, rgba);
  for (let y = 0; y < img.height; y++) out.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + t) * out.width + l) * 4);
  return out;
}

/**
 * Draw src over dst at (x, y) with an extra opacity (straight alpha "over"), in place. Returns dst.
 * @param {Image} dst
 * @param {Image} src
 */
export function compose(dst, src, x = 0, y = 0, opacity = 1) {
  const X0 = Math.max(0, x), Y0 = Math.max(0, y), X1 = Math.min(dst.width, x + src.width), Y1 = Math.min(dst.height, y + src.height);
  const D = dst.data, S = src.data;
  for (let yy = Y0; yy < Y1; yy++) for (let xx = X0; xx < X1; xx++) {
    const s = ((yy - y) * src.width + (xx - x)) * 4, d = (yy * dst.width + xx) * 4, sa = (S[s + 3] / 255) * opacity;
    if (sa <= 0) continue;
    const da = D[d + 3] / 255, oa = sa + da * (1 - sa);
    for (let c = 0; c < 3; c++) D[d + c] = (S[s + c] * sa + D[d + c] * da * (1 - sa)) / oa;
    D[d + 3] = oa * 255;
  }
  return dst;
}

/**
 * Separable box blur, three passes (about a gaussian of sigma r / 2), of a W x H Float32Array, in place.
 * @param {Float32Array} a
 * @returns {Float32Array}
 */
export function blurMask(a, W, H, r) {
  r = Math.max(1, Math.round(r));
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let it = 0; it < 3; it++) {
    for (let y = 0; y < H; y++) { let s = 0; const o = y * W; for (let x = -r; x <= r; x++) s += a[o + Math.min(W - 1, Math.max(0, x))]; for (let x = 0; x < W; x++) { t[o + x] = s / n; s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; } }
    for (let x = 0; x < W; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[Math.min(H - 1, Math.max(0, y)) * W + x]; for (let y = 0; y < H; y++) { a[y * W + x] = s / n; s += t[Math.min(H - 1, y + r + 1) * W + x] - t[Math.max(0, y - r) * W + x]; } }
  }
  return a;
}

/**
 * Chamfer distance (px, weights 1 and sqrt 2) from each inside pixel (mask >= 0.5) to the nearest outside pixel;
 * the image border counts as outside unless edge is false. Outside pixels are 0.
 * @param {ArrayLike<number>} m
 * @returns {Float32Array}
 */
export function insideDistance(m, W, H, edge = true) {
  const d = new Float32Array(W * H), INF = 1e9, A = 1, B = Math.SQRT2;
  for (let i = 0; i < d.length; i++) d[i] = m[i] >= 0.5 ? INF : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + A); else if (edge) v = Math.min(v, A);
    if (y > 0) { v = Math.min(v, d[i - W] + A); if (x > 0) v = Math.min(v, d[i - W - 1] + B); if (x < W - 1) v = Math.min(v, d[i - W + 1] + B); } else if (edge) v = Math.min(v, A);
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + A); else if (edge) v = Math.min(v, A);
    if (y < H - 1) { v = Math.min(v, d[i + W] + A); if (x < W - 1) v = Math.min(v, d[i + W + 1] + B); if (x > 0) v = Math.min(v, d[i + W - 1] + B); } else if (edge) v = Math.min(v, A);
    d[i] = v;
  }
  return d;
}

/**
 * Signed distance (px) of a mask: positive inside (distance to the edge), negative outside (distance to the shape).
 * @param {ArrayLike<number>} m
 * @returns {Float32Array}
 */
export function signedDistance(m, W, H) {
  const inv = new Float32Array(W * H);
  for (let i = 0; i < inv.length; i++) inv[i] = m[i] >= 0.5 ? 0 : 1;
  const din = insideDistance(m, W, H), dout = insideDistance(inv, W, H, false), out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = din[i] > 0 ? din[i] - 0.5 : -(dout[i] - 0.5);
  return out;
}
