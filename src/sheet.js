// Contact sheets: lay out many images in a labelled grid (project review, animation filmstrips).
import { FONT, FONT_H, textWidth, MAX_PIXELS } from './doc.js';
const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const BG = [32, 35, 42, 255], CHECK_DARK = [56, 60, 68, 255], CHECK_LIGHT = [72, 76, 86, 255];

/** blendOver(out[o..o+3], [r, g, b, a]) written back into out, with no arrays made (same arithmetic). */
function blendInto(out, o, r, g, b, a) {
  const sa = (a / 255) * 1;
  if (sa <= 0) return;
  const da = out[o + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) {
    out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
    return;
  }
  const r0 = out[o], g0 = out[o + 1], b0 = out[o + 2];
  out[o] = clamp255((r * sa + r0 * da * (1 - sa)) / oa);
  out[o + 1] = clamp255((g * sa + g0 * da * (1 - sa)) / oa);
  out[o + 2] = clamp255((b * sa + b0 * da * (1 - sa)) / oa);
  out[o + 3] = clamp255(oa * 255);
}

/** Nearest-neighbour resize of an RGBA image to fit inside boxW x boxH (keeps aspect). */
function fitImage(img, boxW, boxH = boxW) {
  if (img.width <= boxW && img.height <= boxH) return img;
  const f = Math.min(boxW / img.width, boxH / img.height);
  const w = Math.max(1, Math.round(img.width * f)), h = Math.max(1, Math.round(img.height * f));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(img.width - 1, Math.floor(x / f)), sy = Math.min(img.height - 1, Math.floor(y / f));
    const s = (sy * img.width + sx) * 4, o = (y * w + x) * 4;
    out[o] = img.data[s];
    out[o + 1] = img.data[s + 1];
    out[o + 2] = img.data[s + 2];
    out[o + 3] = img.data[s + 3];
  }
  return { width: w, height: h, data: out };
}

function drawText(put, text, x, y, color) {
  for (const ch of String(text).toUpperCase()) {
    const g = FONT[ch] || FONT['?'];
    for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') put(x + gx, y + gy, color);
    x += g[0].length + 1;
  }
}

/**
 * Pack images into a grid. items: [{ img: {width,height,data}, label?, sub? }].
 * Each cell is `cell` px square, or (no cell) as wide/tall as the largest image, so wide frames
 * do not get a tall empty box with the label far below. Larger images are scaled down to fit.
 */
/**
 * Layout of a packImages sheet without rendering it: n items of boxW x boxH, `lines` label lines
 * (0, 1 = label, 2 = label + sub). -> {W, H, cols, rows, cellW, cellH, labelH, fits (<= MAX_PIXELS)}
 */
export function packSize(n, boxW, boxH, { columns, labels = true, lines = labels ? 1 : 0, padding = 6 } = {}) {
  const cols = columns ?? Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 1.6))));
  const rows = Math.ceil(n / cols);
  const labelH = labels && lines ? lines * (FONT_H + 2) + 3 : 0;
  const cellW = Math.max(boxW, labels ? 40 : 1), cellH = boxH + labelH;
  const W = cols * (cellW + padding) + padding, H = rows * (cellH + padding) + padding;
  return { W, H, cols, rows, cellW, cellH, labelH, fits: W * H <= MAX_PIXELS };
}
export function packImages(items, { cell, columns, labels = true, padding = 6, checker = true } = {}) {
  if (!items.length) throw new Error('Nothing to put on the sheet');
  const boxW = cell ?? Math.max(...items.map((i) => i.img.width));
  const boxH = cell ?? Math.max(...items.map((i) => i.img.height));
  const lines = labels ? Math.max(...items.map((i) => (i.sub ? 2 : i.label ? 1 : 0))) : 0;
  const { W, H, cols, cellW, cellH, labelH, fits } = packSize(items.length, boxW, boxH, { columns, labels, lines, padding });
  if (!fits) throw new Error(`Sheet would be ${W}x${H}; lower scale/cell or use limit/offset paging`);
  const out = new Uint8ClampedArray(W * H * 4);
  out.set(BG, 0);
  for (let n = 4; n < out.length; n *= 2) out.copyWithin(n, 0, Math.min(n, out.length - n));
  const put = (x, y, c) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    blendInto(out, (y * W + x) * 4, c[0], c[1], c[2], c[3]);
  };
  items.forEach((it, i) => {
    const cx = padding + (i % cols) * (cellW + padding), cy = padding + Math.floor(i / cols) * (cellH + padding);
    const img = fitImage(it.img, boxW, boxH);
    const iw = img.width, ih = img.height, d = img.data;
    const ox = cx + Math.floor((cellW - iw) / 2), oy = cy + Math.floor((boxH - ih) / 2);
    for (let y = 0; y < ih; y++) {
      const py = oy + y;
      if (py < 0 || py >= H) continue;
      for (let x = 0; x < iw; x++) {
        const px = ox + x;
        if (px < 0 || px >= W) continue;
        const p = (y * iw + x) * 4;
        const bg = checker ? (((x >> 2) + (y >> 2)) & 1 ? CHECK_DARK : CHECK_LIGHT) : BG;
        // blendOver(bg, c), in scalars with the same arithmetic
        const sr = d[p], sg = d[p + 1], sb = d[p + 2];
        const sa = (d[p + 3] / 255) * 1;
        let r, g, b, a;
        if (sa <= 0) (r = bg[0]), (g = bg[1]), (b = bg[2]), (a = bg[3]);
        else {
          const da = bg[3] / 255;
          const oa = sa + da * (1 - sa);
          if (oa <= 0) r = g = b = a = 0;
          else {
            r = clamp255((sr * sa + bg[0] * da * (1 - sa)) / oa);
            g = clamp255((sg * sa + bg[1] * da * (1 - sa)) / oa);
            b = clamp255((sb * sa + bg[2] * da * (1 - sa)) / oa);
            a = clamp255(oa * 255);
          }
        }
        blendInto(out, (py * W + px) * 4, r, g, b, a);
      }
    }
    if (labels) {
      [it.label, it.sub].forEach((t, k) => {
        if (!t) return;
        let s = String(t).toUpperCase();
        while (s.length > 1 && textWidth(s) > cellW) s = s.slice(0, -1);
        drawText(put, s, cx + Math.max(0, Math.floor((cellW - textWidth(s)) / 2)), cy + boxH + 3 + k * (FONT_H + 2), k ? [140, 148, 160, 255] : [205, 210, 220, 255]);
      });
    }
  });
  return { width: W, height: H, data: out, columns: cols, cell: boxW === boxH ? boxW : [boxW, boxH] };
}

/**
 * Render canvases as a sheet. Cell size follows the most common canvas size (so one large
 * canvas does not shrink everything); larger canvases are scaled down to fit their cell.
 */
export function renderSheet(docs, { scale, columns, labels = true, tile = 1, tints = new Map(), cell, subs = new Map() } = {}) {
  if (!docs.length) throw new Error('No canvases to put on the sheet');
  const dim = (d) => Math.max(d.width, d.frameHeight || d.height) * tile;
  const counts = new Map();
  for (const d of docs) counts.set(dim(d), (counts.get(dim(d)) || 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  scale = scale ?? Math.max(1, Math.min(8, Math.floor(96 / common)));
  // mixed sizes: give larger canvases room (up to 2x the common size, max 128px) instead of
  // shrinking them to the common cell where they become unreadable
  const biggest = Math.max(...docs.map(dim));
  let cellPx = cell ?? Math.max(common * scale, Math.min(biggest * scale, 2 * common * scale, Math.max(128, common * scale)));
  const build = () => {
    const items = docs.map((d) => {
      // every canvas fills its cell as well as it can: small ones are upscaled, big ones shrunk
      const s = Math.max(1, Math.floor(cellPx / dim(d)));
      return { img: d.render({ scale: s, tile, frame: d.frameHeight ? 0 : undefined, tint: tints.get(d.name) }), label: labels ? d.name : null, sub: labels ? subs.get(d.name) : null };
    });
    return packImages(items, { cell: cellPx, columns, labels });
  };
  for (;;) {
    try {
      const r = build();
      return { ...r, scale };
    } catch (e) {
      // too big: shrink the upscale first, then the cells (larger canvases get downscaled)
      if (!/Sheet would be/.test(e.message)) throw e;
      if (scale > 1) {
        scale--;
        cellPx = Math.min(cellPx, common * scale);
      } else {
        if (cellPx <= 16) throw e;
        cellPx = Math.max(16, Math.floor(cellPx * 0.75));
      }
    }
  }
}
