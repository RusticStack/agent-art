// Pictures of the surface for the agent: each baked map as an image, a sheet of maps, and the UV
// sheet (charts coloured by body, outlined, with names). Drawn here in plain pixels with the
// base raster and vector font; no browser needed.

import { encodePNG } from "../../base/png.js";
import { VFONT_CHARS, vfontPixels } from "../../base/vfont.js";
import type { Bake } from "./bake.ts";
import type { UVLayout } from "./unwrap.ts";

export type MapName =
  "region" | "face" | "position" | "normal" | "occlusion" | "curvature";
export const MAP_NAMES: MapName[] = [
  "region",
  "face",
  "position",
  "normal",
  "occlusion",
  "curvature",
];

const BACK = [34, 36, 40];

/** A distinct colour per index (golden-ratio hues), 0..255. */
export function labelColour(i: number): [number, number, number] {
  const h = (i * 0.61803398875) % 1;
  const s = 0.6,
    l = 0.58;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [
    Math.round(f(0) * 255),
    Math.round(f(8) * 255),
    Math.round(f(4) * 255),
  ];
}

/** One baked map as RGBA8 (size x size). Outside the charts and their padding: dark backdrop. */
export function mapImage(b: Bake, which: MapName): Uint8ClampedArray {
  const S = b.size,
    N = S * S;
  const out = new Uint8ClampedArray(N * 4);
  let lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  if (which === "position")
    for (let i = 0; i < N; i++)
      if (b.filled[i])
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], b.position[i * 3 + k]);
          hi[k] = Math.max(hi[k], b.position[i * 3 + k]);
        }
  if (which === "occlusion" && !b.occlusion.length)
    throw new Error("surface: no occlusion map was baked (occlusion: false)");
  for (let i = 0; i < N; i++) {
    let c: number[] = BACK;
    if (
      b.filled[i] ||
      (which === "region" && b.region[i] >= 0) ||
      (which === "face" && b.face[i] >= 0)
    ) {
      switch (which) {
        case "region":
          c = b.region[i] >= 0 ? labelColour(b.region[i]) : BACK;
          break;
        case "face":
          c = b.face[i] >= 0 ? labelColour(b.face[i] * 7 + 3) : BACK;
          break;
        case "position":
          c = [0, 1, 2].map(
            (k) =>
              ((b.position[i * 3 + k] - lo[k]) / (hi[k] - lo[k] || 1)) * 255,
          );
          break;
        case "normal":
          c = [0, 1, 2].map((k) => (b.normal[i * 3 + k] * 0.5 + 0.5) * 255);
          break;
        case "occlusion":
          c = [
            b.occlusion[i] * 255,
            b.occlusion[i] * 255,
            b.occlusion[i] * 255,
          ];
          break;
        case "curvature": {
          // convex warm, concave cool, flat mid grey
          const v = b.curvature[i];
          c =
            v >= 0
              ? [128 + 127 * v, 128 + 60 * v, 128 - 90 * v]
              : [128 + 90 * v, 128 + 30 * v, 128 - 127 * v];
          break;
        }
      }
    }
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

// ---------- tiny canvas ----------

export class Canvas {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;
  constructor(w: number, h: number, bg: number[] = [24, 25, 28]) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++)
      this.data.set([bg[0], bg[1], bg[2], 255], i * 4);
  }
  /** Copy an RGBA image scaled (nearest) into a box. */
  blit(
    src: Uint8ClampedArray,
    sw: number,
    sh: number,
    x0: number,
    y0: number,
    dw: number,
    dh: number,
  ) {
    for (let y = 0; y < dh; y++) {
      const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
      for (let x = 0; x < dw; x++) {
        const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
        const X = x0 + x,
          Y = y0 + y;
        if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
        const s = (sy * sw + sx) * 4,
          d = (Y * this.w + X) * 4;
        this.data[d] = src[s];
        this.data[d + 1] = src[s + 1];
        this.data[d + 2] = src[s + 2];
        this.data[d + 3] = 255;
      }
    }
  }
  /** Text (vector font, uppercase) with its top-left at x, y; cap height `size`; optional dark plate. */
  text(
    s: string,
    x: number,
    y: number,
    size: number,
    col: number[] = [235, 235, 235],
    plate = false,
  ) {
    const p = vfontPixels(s.toUpperCase(), size);
    if (plate)
      for (let yy = -2; yy < p.height + 2; yy++)
        for (let xx = -3; xx < p.width + 3; xx++)
          this.blend(x + xx, y + yy, [0, 0, 0], 0.6);
    for (let yy = 0; yy < p.height; yy++)
      for (let xx = 0; xx < p.width; xx++) {
        const a = p.mask[yy * p.width + xx];
        if (a > 0) this.blend(x + xx, y + yy, col, a);
      }
    return p.width;
  }
  blend(x: number, y: number, c: number[], a: number) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const d = (y * this.w + x) * 4;
    for (let k = 0; k < 3; k++)
      this.data[d + k] = this.data[d + k] * (1 - a) + c[k] * a;
  }
  line(x0: number, y0: number, x1: number, y1: number, c: number[], a = 1) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    for (let i = 0; i <= n; i++)
      this.blend(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, c, a);
  }
  png(): Uint8Array {
    return encodePNG(this.w, this.h, this.data);
  }
}

/** A sheet of maps side by side, each `tile` px, labelled. */
export function mapSheet(
  b: Bake,
  maps: MapName[] = MAP_NAMES.filter(
    (m) => m !== "occlusion" || b.occlusion.length,
  ),
  tile = Math.min(768, b.size),
  columns = 3,
): Uint8Array {
  const band = 34;
  const cols = Math.min(columns, maps.length);
  const rows = Math.ceil(maps.length / cols);
  const c = new Canvas(cols * (tile + 8) + 8, rows * (tile + band + 8) + 8);
  maps.forEach((m, i) => {
    const x = 8 + (i % cols) * (tile + 8),
      y = 8 + Math.floor(i / cols) * (tile + band + 8);
    c.text(`${m} map`, x + 4, y + 8, 16);
    c.blit(mapImage(b, m), b.size, b.size, x, y + band, tile, tile);
  });
  return c.png();
}

/**
 * The UV sheet: the atlas with each chart filled in its body's colour (or the base colour map
 * when given), triangle edges faint, chart outlines bright, and each body's name on its largest
 * chart. `px` is the side of the drawn atlas.
 */
export function uvSheet(
  l: UVLayout,
  opts: {
    bodyOf?: (regionName: string) => string;
    image?: Uint8ClampedArray;
    px?: number;
    title?: string;
  } = {},
): Uint8Array {
  const px = opts.px ?? Math.min(1600, Math.max(800, l.size));
  const band = 40;
  const bodyOfName = opts.bodyOf ?? ((n: string) => n.split(":")[0]);
  // every body is named: on its chart where the name fits, else by a number keyed under the atlas
  const names = uvLabels(l, px, bodyOfName);
  const keyCols = Math.max(1, Math.floor(px / 230));
  const keyRows = Math.ceil(names.unnamed.length / keyCols);
  const keyH = keyRows ? keyRows * 17 + 30 : 0;
  const c = new Canvas(px + 16, px + band + 16 + keyH);
  const X = (u: number) => 8 + u * px,
    Y = (v: number) => band + 8 + v * px;
  const bodyOf = opts.bodyOf ?? ((n: string) => n.split(":")[0]);
  const bodyNames = [...new Set(l.regionNames.map(bodyOf))].sort();
  const bodyIdx = new Map(bodyNames.map((b, i) => [b, i]));
  // fill: base colour map scaled, or chart colour per body
  if (opts.image) c.blit(opts.image, l.size, l.size, 8, band + 8, px, px);
  const T = l.chartOf.length;
  const uv = l.uv;
  if (!opts.image) {
    for (let t = 0; t < T; t++) {
      const col = labelColour(
        bodyIdx.get(bodyOf(l.regionNames[l.charts[l.chartOf[t]].region]))!,
      );
      fillTri(
        c,
        X(uv[t * 6]),
        Y(uv[t * 6 + 1]),
        X(uv[t * 6 + 2]),
        Y(uv[t * 6 + 3]),
        X(uv[t * 6 + 4]),
        Y(uv[t * 6 + 5]),
        col,
      );
    }
    for (let t = 0; t < T; t++)
      for (let e = 0; e < 3; e++) {
        const f = (e + 1) % 3;
        c.line(
          X(uv[t * 6 + e * 2]),
          Y(uv[t * 6 + e * 2 + 1]),
          X(uv[t * 6 + f * 2]),
          Y(uv[t * 6 + f * 2 + 1]),
          [0, 0, 0],
          0.18,
        );
      }
  }
  // chart outlines: edges used by one triangle of the chart
  const count = new Map<string, number>();
  const key = (t: number, e: number) => {
    const f = (e + 1) % 3;
    const a = `${uv[t * 6 + e * 2].toFixed(6)},${uv[t * 6 + e * 2 + 1].toFixed(6)}`;
    const b = `${uv[t * 6 + f * 2].toFixed(6)},${uv[t * 6 + f * 2 + 1].toFixed(6)}`;
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  };
  for (let t = 0; t < T; t++)
    for (let e = 0; e < 3; e++)
      count.set(key(t, e), (count.get(key(t, e)) ?? 0) + 1);
  for (let t = 0; t < T; t++)
    for (let e = 0; e < 3; e++)
      if (count.get(key(t, e)) === 1) {
        const f = (e + 1) % 3;
        c.line(
          X(uv[t * 6 + e * 2]),
          Y(uv[t * 6 + e * 2 + 1]),
          X(uv[t * 6 + f * 2]),
          Y(uv[t * 6 + f * 2 + 1]),
          [250, 250, 250],
          0.9,
        );
      }
  for (const n of names.placed)
    c.text(n.name, n.x, n.y, n.size, [255, 255, 255], true);
  // the others: a number on their largest chart, the number and name in the key
  const largest = new Map<string, number>();
  for (const ch of l.charts) {
    const b = bodyOf(l.regionNames[ch.region]);
    const k = largest.get(b);
    if (
      k === undefined ||
      ch.box[2] * ch.box[3] > l.charts[k].box[2] * l.charts[k].box[3]
    )
      largest.set(b, ch.id);
  }
  const kx = px / l.size;
  names.unnamed.forEach((b, i) => {
    const ch = l.charts[largest.get(b)!];
    c.text(
      String(i + 1),
      8 + (ch.box[0] + ch.box[2] / 2) * kx - 4,
      band + 8 + (ch.box[1] + ch.box[3] / 2) * kx - 5,
      10,
      [255, 255, 120],
      true,
    );
    const col = i % keyCols,
      row = Math.floor(i / keyCols);
    c.text(
      `${i + 1} ${[...b.toUpperCase()].map((ch) => (VFONT_CHARS.includes(ch) ? ch : "/")).join("")}`,
      12 + col * 230,
      px + band + 16 + 22 + row * 17,
      11,
      [235, 235, 200],
    );
  });
  if (names.unnamed.length)
    c.text(
      `bodies by number (no room for the name on their charts):`,
      12,
      px + band + 16 + 4,
      12,
    );
  const unnamed = names.unnamed.length;
  const s = l.stats;
  c.text(
    opts.title ??
      `uv ${l.size} x ${l.size}, ${s.charts} charts, ${Math.round(l.density)} texels/m, coverage ${(s.coverage * 100).toFixed(0)} %, worst stretch ${s.worstStretch.toFixed(3)}${unnamed ? `, ${unnamed} bodies named by number (key below)` : ""}`,
    10,
    12,
    15,
  );
  return c.png();
}

function fillTri(
  c: Canvas,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  col: number[],
) {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))),
    maxX = Math.min(c.w - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))),
    maxY = Math.min(c.h - 1, Math.ceil(Math.max(y0, y1, y2)));
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(det) < 1e-12) {
    c.blend((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, col, 1);
    return;
  }
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5,
        py = y + 0.5;
      const l1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / det;
      const l2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / det;
      if (l1 < -0.02 || l2 < -0.02 || 1 - l1 - l2 < -0.02) continue;
      c.blend(x, y, col, 1);
    }
}

/**
 * Where the UV sheet names its bodies: each body on one of its larger charts where the name fits and
 * touches no other name (larger bodies choose first). Sheet pixels for an atlas drawn `px` wide;
 * `rect` is the name with its plate.
 */
export function uvLabels(
  l: UVLayout,
  px: number,
  bodyOf: (regionName: string) => string = (n) => n.split(":")[0],
): {
  placed: {
    name: string;
    x: number;
    y: number;
    size: number;
    rect: [number, number, number, number];
  }[];
  unnamed: string[];
} {
  const band = 40;
  const k = px / l.size;
  const byBody = new Map<string, number[]>();
  for (const ch of l.charts) {
    const b = bodyOf(l.regionNames[ch.region]);
    let list = byBody.get(b);
    if (!list) byBody.set(b, (list = []));
    list.push(ch.id);
  }
  const area = (id: number) => l.charts[id].box[2] * l.charts[id].box[3];
  for (const list of byBody.values())
    list.sort((a, b) => area(b) - area(a) || a - b);
  const order = [...byBody].sort(
    (a, b) => area(b[1][0]) - area(a[1][0]) || (a[0] < b[0] ? -1 : 1),
  );
  const placed: {
    name: string;
    x: number;
    y: number;
    size: number;
    rect: [number, number, number, number];
  }[] = [];
  const hits = (r: [number, number, number, number]) =>
    placed.some(
      ({ rect: q }) =>
        r[0] < q[0] + q[2] &&
        q[0] < r[0] + r[2] &&
        r[1] < q[1] + q[3] &&
        q[1] < r[1] + r[3],
    );
  const unnamed: string[] = [];
  for (const [b, list] of order) {
    let done = false;
    for (const id of list.slice(0, 8)) {
      const ch = l.charts[id];
      const bw = ch.box[2] * k,
        bh = ch.box[3] * k;
      if (bw < 30 || bh < 12) break;
      const size = Math.max(9, Math.min(16, bh * 0.4));
      const glyph = vfontPixels(b.toUpperCase(), size);
      const w = glyph.width + 6,
        h = glyph.height + 4;
      if (w > bw + 20) continue;
      const x0 = 8 + ch.box[0] * k,
        y0 = band + 8 + ch.box[1] * k;
      // top left, bottom left, middle of the chart
      for (const [x, y] of [
        [x0 + 3, y0 + 3],
        [x0 + 3, y0 + bh - h],
        [x0 + (bw - w) / 2 + 3, y0 + (bh - h) / 2],
      ]) {
        const rect: [number, number, number, number] = [x - 3, y - 2, w, h];
        if (hits(rect)) continue;
        placed.push({ name: b, x, y, size, rect });
        done = true;
        break;
      }
      if (done) break;
    }
    if (!done) unnamed.push(b);
  }
  return { placed, unnamed };
}
