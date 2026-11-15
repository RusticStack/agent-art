// Raster work of the close-up sheets: cut and scale boxes of aligned renders, the picture's
// foreground by flood fill from the border, a render's model mask against its backdrop, the
// silhouette distance between two masks, the local shift that best lays one mask on another, and
// the sheets themselves (panels side by side under a label, an index of thumbnails).
// Picture px: x right, y down. Rasters are RGB, 3 bytes per px.
import { encodePng, renderCrop, type Raster } from "../backends/picture.ts";
import { distanceTo } from "./project.ts";

export type Box = [number, number, number, number];
export type Rgb = { width: number; height: number; data: Uint8Array };

/** A raster as 3 channels (drops alpha, spreads grey). */
export function rgbOf(r: Raster): Rgb {
  if (r.channels === 3)
    return { width: r.width, height: r.height, data: r.data };
  const n = r.width * r.height;
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++)
      out[3 * i + c] = r.data[i * r.channels + Math.min(c, r.channels - 1)]!;
  return { width: r.width, height: r.height, data: out };
}

/**
 * The box (source px, may reach outside) scaled to ow x oh: bilinear, averaged over 2 x 2 samples
 * per output px when shrinking. Outside the source: the fill colour.
 */
export function cutScaled(
  src: Rgb,
  box: Box,
  ow: number,
  oh: number,
  fill: [number, number, number] = [24, 24, 28],
): Uint8Array {
  const out = new Uint8Array(ow * oh * 3);
  const sx = box[2] / ow;
  const sy = box[3] / oh;
  const n = sx > 1.2 || sy > 1.2 ? 2 : 1;
  const W = src.width;
  const H = src.height;
  const d = src.data;
  const acc = [0, 0, 0];
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      acc[0] = acc[1] = acc[2] = 0;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const fx = box[0] + (x + (i + 0.5) / n) * sx - 0.5;
          const fy = box[1] + (y + (j + 0.5) / n) * sy - 0.5;
          if (fx < -0.5 || fy < -0.5 || fx > W - 0.5 || fy > H - 0.5) {
            acc[0] += fill[0];
            acc[1] += fill[1];
            acc[2] += fill[2];
            continue;
          }
          const cx = Math.min(W - 1, Math.max(0, fx));
          const cy = Math.min(H - 1, Math.max(0, fy));
          const x0 = Math.floor(cx);
          const y0 = Math.floor(cy);
          const x1 = Math.min(W - 1, x0 + 1);
          const y1 = Math.min(H - 1, y0 + 1);
          const ax = cx - x0;
          const ay = cy - y0;
          for (let c = 0; c < 3; c++)
            acc[c] +=
              (d[3 * (y0 * W + x0) + c]! * (1 - ax) +
                d[3 * (y0 * W + x1) + c]! * ax) *
                (1 - ay) +
              (d[3 * (y1 * W + x0) + c]! * (1 - ax) +
                d[3 * (y1 * W + x1) + c]! * ax) *
                ay;
        }
      const o = 3 * (y * ow + x);
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(acc[c]! / (n * n));
    }
  return out;
}

/** The commonest of the four corner colours: a render's backdrop. */
export function cornerColour(r: Rgb): [number, number, number] {
  const W = r.width;
  const H = r.height;
  const at = (x: number, y: number): [number, number, number] => {
    const i = 3 * (y * W + x);
    return [r.data[i]!, r.data[i + 1]!, r.data[i + 2]!];
  };
  const cs = [at(1, 1), at(W - 2, 1), at(1, H - 2), at(W - 2, H - 2)];
  let best = cs[0]!;
  let most = 0;
  for (const c of cs) {
    const n = cs.filter(
      (o) =>
        Math.abs(o[0] - c[0]) + Math.abs(o[1] - c[1]) + Math.abs(o[2] - c[2]) <
        12,
    ).length;
    if (n > most) ((most = n), (best = c));
  }
  return best;
}

/** Model px of a render: every px that differs from the backdrop colour by more than `tol`. */
export function modelMask(r: Rgb, tol = 10): Uint8Array {
  const bg = cornerColour(r);
  const n = r.width * r.height;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d =
      Math.abs(r.data[3 * i]! - bg[0]) +
      Math.abs(r.data[3 * i + 1]! - bg[1]) +
      Math.abs(r.data[3 * i + 2]! - bg[2]);
    if (d > tol) m[i] = 1;
  }
  return m;
}

/**
 * The picture's foreground: everything not reached by a flood from the border through px within
 * `tol` (sum over r, g, b) of the border's commonest colour. A busy backdrop leaves most px in
 * the foreground: the skip test then keeps every tile.
 */
export function pictureForeground(r: Rgb, tol = 48): Uint8Array {
  const W = r.width;
  const H = r.height;
  const d = r.data;
  // the border's commonest colour, by coarse bins
  const bins = new Map<number, number[]>();
  const add = (x: number, y: number) => {
    const i = 3 * (y * W + x);
    const k = ((d[i]! >> 4) << 8) | ((d[i + 1]! >> 4) << 4) | (d[i + 2]! >> 4);
    const b = bins.get(k);
    if (b)
      ((b[0]! += 1),
        (b[1]! += d[i]!),
        (b[2]! += d[i + 1]!),
        (b[3]! += d[i + 2]!));
    else bins.set(k, [1, d[i]!, d[i + 1]!, d[i + 2]!]);
  };
  for (let x = 0; x < W; x++) (add(x, 0), add(x, H - 1));
  for (let y = 0; y < H; y++) (add(0, y), add(W - 1, y));
  let top: number[] = [0, 0, 0, 0];
  for (const b of bins.values()) if (b[0]! > top[0]!) top = b;
  const bg = [top[1]! / top[0]!, top[2]! / top[0]!, top[3]! / top[0]!];
  const near = (i: number) =>
    Math.abs(d[3 * i]! - bg[0]!) +
      Math.abs(d[3 * i + 1]! - bg[1]!) +
      Math.abs(d[3 * i + 2]! - bg[2]!) <=
    tol;
  const back = new Uint8Array(W * H);
  const stack: number[] = [];
  const seed = (i: number) => {
    if (!back[i] && near(i)) ((back[i] = 1), stack.push(i));
  };
  for (let x = 0; x < W; x++) (seed(x), seed((H - 1) * W + x));
  for (let y = 0; y < H; y++) (seed(y * W), seed(y * W + W - 1));
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % W;
    if (x > 0) seed(i - 1);
    if (x < W - 1) seed(i + 1);
    if (i >= W) seed(i - W);
    if (i < W * (H - 1)) seed(i + W);
  }
  const fg = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) fg[i] = back[i] ? 0 : 1;
  return fg;
}

/** Share of set px of a mask inside a box (mask px). */
export function shareIn(m: Uint8Array, W: number, H: number, b: Box): number {
  const x0 = Math.max(0, Math.floor(b[0]));
  const y0 = Math.max(0, Math.floor(b[1]));
  const x1 = Math.min(W, Math.ceil(b[0] + b[2]));
  const y1 = Math.min(H, Math.ceil(b[1] + b[3]));
  let n = 0;
  let a = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) ((a += 1), (n += m[y * W + x]!));
  return a ? n / a : 0;
}

/** The box round every set px, or null. */
export function maskBox(m: Uint8Array, W: number, H: number): Box | null {
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (m[y * W + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

/** Border px of a mask: set px with an unset 4-neighbour (the frame counts as unset). */
export function borderOf(m: Uint8Array, W: number, H: number): Uint8Array {
  const b = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!m[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === W - 1 ||
        y === H - 1 ||
        !m[i - 1] ||
        !m[i + 1] ||
        !m[i - W] ||
        !m[i + W]
      )
        b[i] = 1;
    }
  return b;
}

/**
 * Silhouette distances between a model mask and a picture mask of one size: for every border
 * px of either, the distance to the other's border (px). With a box, only border px inside it.
 */
export type SilhouetteField = {
  W: number;
  H: number;
  bm: Uint8Array;
  bp: Uint8Array;
  dm: Float32Array;
  dp: Float32Array;
};

export function silhouetteField(
  model: Uint8Array,
  pic: Uint8Array,
  W: number,
  H: number,
): SilhouetteField {
  const bm = borderOf(model, W, H);
  const bp = borderOf(pic, W, H);
  return { W, H, bm, bp, dm: distanceTo(bm, W, H), dp: distanceTo(bp, W, H) };
}

/** Median and largest silhouette distance (px of the field) inside a box; null without both borders. */
export function silhouetteGap(
  f: SilhouetteField,
  b?: Box,
): { median: number; largest: number; at: [number, number] } | null {
  const x0 = b ? Math.max(0, Math.floor(b[0])) : 0;
  const y0 = b ? Math.max(0, Math.floor(b[1])) : 0;
  const x1 = b ? Math.min(f.W, Math.ceil(b[0] + b[2])) : f.W;
  const y1 = b ? Math.min(f.H, Math.ceil(b[1] + b[3])) : f.H;
  const all: number[] = [];
  let nm = 0;
  let np = 0;
  let big = -1;
  let at: [number, number] = [0, 0];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = y * f.W + x;
      // the frame of the render is not a silhouette
      if (x === 0 || y === 0 || x === f.W - 1 || y === f.H - 1) continue;
      if (f.bm[i]) {
        nm++;
        const v = f.dp[i]!;
        all.push(v);
        if (v > big) ((big = v), (at = [x, y]));
      }
      if (f.bp[i]) {
        np++;
        const v = f.dm[i]!;
        all.push(v);
        if (v > big) ((big = v), (at = [x, y]));
      }
    }
  if (!nm || !np) return null;
  all.sort((a, c) => a - c);
  return { median: all[Math.floor(all.length / 2)]!, largest: big, at };
}

/**
 * The shift (dx, dy) in mask px, within `reach`, that lays the model mask best on the picture mask
 * inside a box (fewest px set in one and not the other): the model's content at box + shift
 * matches the picture's at box. Coarse search on a quarter grid, then a fine one round it.
 */
export function bestShift(
  model: Uint8Array,
  pic: Uint8Array,
  W: number,
  H: number,
  b: Box,
  reach: number,
): { dx: number; dy: number; before: number; after: number } {
  const x0 = Math.max(0, Math.floor(b[0]));
  const y0 = Math.max(0, Math.floor(b[1]));
  const x1 = Math.min(W, Math.ceil(b[0] + b[2]));
  const y1 = Math.min(H, Math.ceil(b[1] + b[3]));
  const cost = (dx: number, dy: number, step: number) => {
    let c = 0;
    let n = 0;
    for (let y = y0; y < y1; y += step)
      for (let x = x0; x < x1; x += step) {
        const mx = x + dx;
        const my = y + dy;
        const mv =
          mx >= 0 && my >= 0 && mx < W && my < H ? model[my * W + mx]! : 0;
        if (mv !== pic[y * W + x]) c++;
        n++;
      }
    return n ? c / n : 0;
  };
  const step = Math.max(1, Math.round(Math.min(x1 - x0, y1 - y0) / 120));
  const cs = Math.max(1, Math.round(reach / 12));
  let best = { dx: 0, dy: 0, c: cost(0, 0, step) };
  const before = best.c;
  for (let dy = -reach; dy <= reach; dy += cs)
    for (let dx = -reach; dx <= reach; dx += cs) {
      const c = cost(dx, dy, step * 2);
      if (c < best.c - 1e-9) best = { dx, dy, c };
    }
  const c0 = { ...best };
  best.c = cost(best.dx, best.dy, step);
  for (let dy = c0.dy - cs; dy <= c0.dy + cs; dy++)
    for (let dx = c0.dx - cs; dx <= c0.dx + cs; dx++) {
      const c = cost(dx, dy, step);
      if (c < best.c - 1e-9) best = { dx, dy, c };
    }
  // a shift that does not lay the masks better than none is no shift
  if (!(best.c < before * 0.97)) return { dx: 0, dy: 0, before, after: before };
  return { dx: best.dx, dy: best.dy, before, after: best.c };
}

// ---------------------------------------------------------------- sheets

const esc = (s: string) =>
  s.replace(/[<>&"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : "&quot;",
  );

/** Text lines wrapped to a width at about 0.55 em per character. */
function wrap(lines: string[], width: number, size: number): string[] {
  const per = Math.max(30, Math.floor((width - 16) / (size * 0.55)));
  return lines.flatMap((l) => {
    const out: string[] = [];
    let rest = l;
    while (rest.length > per) {
      let cut = rest.lastIndexOf(" ", per);
      if (cut < per / 2) cut = per;
      out.push(rest.slice(0, cut));
      rest = `  ${rest.slice(cut).trimStart()}`;
    }
    out.push(rest);
    return out;
  });
}

/**
 * One sheet: panels of one size side by side, each with a caption, under label lines (the first
 * bold-sized), written as PNG. `warn` lines are drawn in orange.
 */
export async function writePanels(
  panels: { rgb: Uint8Array; caption: string }[],
  pw: number,
  ph: number,
  label: string[],
  warn: string[],
  file: string,
): Promise<{ width: number; height: number }> {
  const gap = 8;
  const cap = 24;
  const Wt = panels.length * (pw + gap) + gap;
  const head = wrap([label[0] ?? ""], Wt, 17);
  const rest = wrap([...label.slice(1)], Wt, 14);
  const wl = wrap(warn, Wt, 14);
  const top = 8 + head.length * 22 + rest.length * 18 + wl.length * 18 + 4;
  const Ht = top + cap + ph + gap;
  const data = new Uint8Array(Wt * Ht * 3);
  for (let i = 0; i < Wt * Ht; i++)
    ((data[3 * i] = 21), (data[3 * i + 1] = 23), (data[3 * i + 2] = 26));
  panels.forEach((p, k) => {
    const x0 = gap + k * (pw + gap);
    for (let y = 0; y < cap; y++)
      for (let x = 0; x < pw; x++) {
        const o = 3 * ((top + y) * Wt + x0 + x);
        ((data[o] = 35), (data[o + 1] = 38), (data[o + 2] = 43));
      }
    for (let y = 0; y < ph; y++) {
      const o = 3 * ((top + cap + y) * Wt + x0);
      data.set(p.rgb.subarray(3 * y * pw, 3 * (y + 1) * pw), o);
    }
  });
  let y = 8;
  const svg: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Wt}" height="${Ht}">`,
  ];
  for (const l of head) {
    y += 22;
    svg.push(
      `<text x="8" y="${y - 5}" fill="#f2f2f2" font-size="17" font-family="Arial, Helvetica, sans-serif">${esc(l)}</text>`,
    );
  }
  for (const l of rest) {
    y += 18;
    svg.push(
      `<text x="8" y="${y - 4}" fill="#cfd3d8" font-size="14" font-family="Arial, Helvetica, sans-serif">${esc(l)}</text>`,
    );
  }
  for (const l of wl) {
    y += 18;
    svg.push(
      `<text x="8" y="${y - 4}" fill="#ffa040" font-size="14" font-family="Arial, Helvetica, sans-serif">${esc(l)}</text>`,
    );
  }
  panels.forEach((p, k) =>
    svg.push(
      `<text x="${gap + k * (pw + gap) + 6}" y="${top + cap - 7}" fill="#cfd3d8" font-size="14" font-family="Arial, Helvetica, sans-serif">${esc(p.caption)}</text>`,
    ),
  );
  svg.push("</svg>");
  const png = await encodePng({ width: Wt, height: Ht, channels: 3, data });
  await renderCrop(
    png,
    { x: 0, y: 0, w: Wt, h: Ht },
    1,
    { left: 0, top: 0 },
    svg.join(""),
    file,
  );
  return { width: Wt, height: Ht };
}

/** An index: thumbnails (already scaled, RGB) in rows under a title, each with its label. */
export async function writeIndex(
  title: string,
  thumbs: { rgb: Rgb; label: string; warn?: boolean }[],
  file: string,
  columns = 5,
): Promise<void> {
  const tw = Math.max(1, ...thumbs.map((t) => t.rgb.width));
  const gap = 8;
  const lab = 22;
  const head = 40;
  const rows: number[] = [];
  for (let i = 0; i < thumbs.length; i += columns)
    rows.push(
      Math.max(1, ...thumbs.slice(i, i + columns).map((t) => t.rgb.height)) +
        lab,
    );
  const Wt = columns * (tw + gap) + gap;
  const Ht = head + rows.reduce((a, b) => a + b + gap, 0) + gap;
  const data = new Uint8Array(Wt * Ht * 3);
  for (let i = 0; i < Wt * Ht; i++)
    ((data[3 * i] = 30), (data[3 * i + 1] = 32), (data[3 * i + 2] = 36));
  const svg: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Wt}" height="${Ht}">`,
    `<text x="8" y="28" fill="#f2f2f2" font-size="22" font-family="Arial, Helvetica, sans-serif">${esc(title)}</text>`,
  ];
  let y = head;
  thumbs.forEach((t, i) => {
    const c = i % columns;
    if (i && c === 0) y += rows[i / columns - 1]! + gap;
    const x0 = gap + c * (tw + gap);
    for (let yy = 0; yy < t.rgb.height; yy++)
      data.set(
        t.rgb.data.subarray(3 * yy * t.rgb.width, 3 * (yy + 1) * t.rgb.width),
        3 * ((y + yy) * Wt + x0),
      );
    svg.push(
      `<text x="${x0 + 4}" y="${y + t.rgb.height + 16}" fill="${t.warn ? "#ffa040" : "#e8e8e8"}" font-size="15" font-family="Arial, Helvetica, sans-serif">${esc(t.label)}</text>`,
    );
  });
  svg.push("</svg>");
  const png = await encodePng({ width: Wt, height: Ht, channels: 3, data });
  await renderCrop(
    png,
    { x: 0, y: 0, w: Wt, h: Ht },
    1,
    { left: 0, top: 0 },
    svg.join(""),
    file,
  );
}
