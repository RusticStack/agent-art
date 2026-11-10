// Box-filter mip chain for an RGBA8 image (libktx's JS binding cannot generate mips itself).
// sRGB data is averaged in linear light, normal maps are renormalised, everything else is a plain average.
const S2L = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; S2L[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const L2S = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));

export function buildMips(rgba, w, h, kind) {
  const levels = [{ w, h, data: rgba }];
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), src = levels[levels.length - 1].data, dst = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1), y0 = Math.min(h - 1, y * 2), y1 = Math.min(h - 1, y * 2 + 1);
      const px = [(y0 * w + x0) * 4, (y0 * w + x1) * 4, (y1 * w + x0) * 4, (y1 * w + x1) * 4], o = (y * nw + x) * 4;
      if (kind === 'normal') {
        let a = 0, b = 0, c = 0;
        for (const p of px) { a += src[p] / 127.5 - 1; b += src[p + 1] / 127.5 - 1; c += src[p + 2] / 127.5 - 1; }
        const l = Math.hypot(a, b, c) || 1;
        dst[o] = Math.round((a / l * 0.5 + 0.5) * 255); dst[o + 1] = Math.round((b / l * 0.5 + 0.5) * 255); dst[o + 2] = Math.round((c / l * 0.5 + 0.5) * 255); dst[o + 3] = 255;
      } else {
        for (let k = 0; k < 3; k++) {
          let s = 0;
          if (kind === 'base') { for (const p of px) s += S2L[src[p + k]]; dst[o + k] = L2S(s / 4); } else { for (const p of px) s += src[p + k]; dst[o + k] = Math.round(s / 4); }
        }
        let a = 0; for (const p of px) a += src[p + 3]; dst[o + 3] = Math.round(a / 4);
      }
    }
    levels.push({ w: nw, h: nh, data: dst }); w = nw; h = nh;
  }
  return levels;
}
