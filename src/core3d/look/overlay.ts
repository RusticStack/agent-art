// What the page drew over or into a shaded tile, on the CPU (studio.js `buildMesh` hard edges,
// seams and fault triangles; `renderView` marks and fit numbers): plain 2D drawing on the tile's
// RGBA rows, with a depth picture of the visible surface for lines that hide behind the model.
import { vfontPixels } from "../../base/vfont.js";
import type { RasterKernels } from "../backends/kernels.ts";

type V3 = [number, number, number];

/** One tile: RGBA rows (top down), its size and the projection (column-major, 16). */
export type Tile = { rgba: Uint8Array; w: number; h: number; vp: Float64Array };

export const hexRgb = (h: string): V3 => {
  const s = h.replace("#", "");
  const n = parseInt(s.length === 3 ? s.replace(/./g, (c) => c + c) : s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** A point to the tile: pixel x, y (top down) and the depth in NDC (-1 near, 1 far). */
export function toPixel(t: Tile, p: number[]): V3 {
  const m = t.vp;
  const cx = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const cy = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const cz = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
  const cw = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [((cx / cw + 1) / 2) * t.w, ((1 - cy / cw) / 2) * t.h, cz / cw];
}

/** The id pass of the turned triangles (ids per triangle; null: triangle number + 1). */
export function idsOf(
  raster: RasterKernels,
  t: Tile,
  pos: Float64Array,
  tri: Uint32Array,
  ids: Uint32Array | null,
  threads?: number,
): Uint32Array {
  const T = tri.length / 3;
  const own = ids ?? Uint32Array.from({ length: T }, (_, i) => i + 1);
  const I = new Float64Array(16);
  I[0] = I[5] = I[10] = I[15] = 1;
  return raster.ids(
    {
      pos,
      tri,
      ids: own,
      mats: I,
      draws: Uint32Array.from([0, T]),
      viewProj: t.vp,
      cull: 0,
    },
    t.w,
    t.h,
    { threads },
  ).ids;
}

/** Depth (NDC) of the visible surface at each pixel centre, pushed back by the surface's polygon
 *  offset (factor 1, units 1, as the page's materials); 2 where no surface. */
export function surfaceDepth(
  t: Tile,
  pos: Float64Array,
  tri: Uint32Array,
  triIds: Uint32Array,
): Float64Array {
  const { w, h } = t;
  const out = new Float64Array(w * h).fill(2);
  const planes = new Map<number, [number, number, number, number]>();
  const plane = (id: number) => {
    let pl = planes.get(id);
    if (pl) return pl;
    const k = (id - 1) * 3;
    const c = [0, 1, 2].map((j) => {
      const v = tri[k + j] * 3;
      return toPixel(t, [pos[v], pos[v + 1], pos[v + 2]]);
    });
    // z = a x + b y + c over the screen
    const [p0, p1, p2] = c;
    const ux = p1[0] - p0[0],
      uy = p1[1] - p0[1],
      uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0],
      vy = p2[1] - p0[1],
      vz = p2[2] - p0[2];
    const det = ux * vy - uy * vx;
    const a = det ? (uz * vy - uy * vz) / det : 0;
    const b = det ? (ux * vz - uz * vx) / det : 0;
    // polygon offset: the largest slope per pixel plus one unit of a 24-bit depth (in NDC: 2 / 2^24)
    const off = (Math.max(Math.abs(a), Math.abs(b)) + 2 / 16777216) * 1;
    pl = [a, b, p0[2] - a * p0[0] - b * p0[1], off];
    planes.set(id, pl);
    return pl;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const id = triIds[y * w + x];
      if (!id) continue;
      const [a, b, c, off] = plane(id);
      out[y * w + x] = a * (x + 0.5) + b * (y + 0.5) + c + off;
    }
  return out;
}

function blend(t: Tile, x: number, y: number, c: V3, a: number): void {
  if (x < 0 || y < 0 || x >= t.w || y >= t.h || !(a > 0)) return;
  const o = (y * t.w + x) * 4;
  for (let k = 0; k < 3; k++)
    t.rgba[o + k] = Math.round(t.rgba[o + k] * (1 - a) + c[k] * a);
}

/** Segments (6 numbers each, turned coordinates) as 1 px lines, as WebGL draws line segments:
 *  `depth` null draws every pixel; else a pixel is drawn where the line is in front of the
 *  surface depth plus `bias` (NDC). */
export function lines(
  t: Tile,
  segs: ArrayLike<number>,
  colour: V3,
  alpha: number,
  depth: Float64Array | null,
  bias = 0,
  aa = false,
): void {
  if (aa) return aaLines(t, segs, colour, alpha, depth, bias);
  for (let s = 0; s + 5 < segs.length; s += 6) {
    const a = toPixel(t, [segs[s], segs[s + 1], segs[s + 2]]);
    const b = toPixel(t, [segs[s + 3], segs[s + 4], segs[s + 5]]);
    const n = Math.max(
      1,
      Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))),
    );
    let last = -1;
    for (let i = 0; i <= n; i++) {
      const f = (i + 0.5) / (n + 1);
      const x = Math.floor(a[0] + (b[0] - a[0]) * f),
        y = Math.floor(a[1] + (b[1] - a[1]) * f);
      if (x < 0 || y < 0 || x >= t.w || y >= t.h) continue;
      const p = y * t.w + x;
      if (p === last) continue;
      last = p;
      const z = a[2] + (b[2] - a[2]) * f;
      if (depth && !(z <= depth[p] + bias)) continue;
      blend(t, x, y, colour, alpha);
    }
  }
}

/** The four sample points of a pixel (render-spec: the standard 4-sample table, y down). */
const AA_SAMPLES = [
  [0.375, 0.125],
  [0.875, 0.375],
  [0.125, 0.625],
  [0.625, 0.875],
];

/**
 * 1 px lines antialiased as the faces are: each pixel's share of the four samples that fall
 * inside the line (a 1 px wide band round the segment), depth tested at the pixel centre.
 */
function aaLines(
  t: Tile,
  segs: ArrayLike<number>,
  colour: V3,
  alpha: number,
  depth: Float64Array | null,
  bias: number,
): void {
  for (let s = 0; s + 5 < segs.length; s += 6) {
    const a = toPixel(t, [segs[s], segs[s + 1], segs[s + 2]]);
    const b = toPixel(t, [segs[s + 3], segs[s + 4], segs[s + 5]]);
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - 1));
    const x1 = Math.min(t.w - 1, Math.floor(Math.max(a[0], b[0]) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - 1));
    const y1 = Math.min(t.h - 1, Math.floor(Math.max(a[1], b[1]) + 1));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        let inside = 0;
        for (const [sx, sy] of AA_SAMPLES) {
          const px = x + sx - a[0],
            py = y + sy - a[1];
          const f =
            len2 > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / len2)) : 0;
          const ex = px - dx * f,
            ey = py - dy * f;
          if (ex * ex + ey * ey <= 0.25) inside++;
        }
        if (!inside) continue;
        if (depth) {
          const cx = x + 0.5 - a[0],
            cy = y + 0.5 - a[1];
          const f =
            len2 > 0 ? Math.min(1, Math.max(0, (cx * dx + cy * dy) / len2)) : 0;
          const z = a[2] + (b[2] - a[2]) * f;
          if (!(z <= depth[y * t.w + x] + bias)) continue;
        }
        blend(t, x, y, colour, (alpha * inside) / 4);
      }
  }
}

/** Triangles filled at pixel centres, no depth test (the page's fault triangles). */
export function fillTriangles(
  t: Tile,
  pos: Float64Array,
  tri: Uint32Array,
  which: Iterable<number>,
  colour: V3,
  alpha: number,
): void {
  for (const k of which) {
    const c = [0, 1, 2].map((j) => {
      const v = tri[k * 3 + j] * 3;
      return toPixel(t, [pos[v], pos[v + 1], pos[v + 2]]);
    });
    const x0 = Math.max(0, Math.floor(Math.min(c[0][0], c[1][0], c[2][0])));
    const x1 = Math.min(
      t.w - 1,
      Math.ceil(Math.max(c[0][0], c[1][0], c[2][0])),
    );
    const y0 = Math.max(0, Math.floor(Math.min(c[0][1], c[1][1], c[2][1])));
    const y1 = Math.min(
      t.h - 1,
      Math.ceil(Math.max(c[0][1], c[1][1], c[2][1])),
    );
    const e = (p: V3, q: V3, x: number, y: number) =>
      (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const area = e(c[0], c[1], c[2][0], c[2][1]);
    if (!area) continue;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 = e(c[1], c[2], px, py) / area,
          w1 = e(c[2], c[0], px, py) / area,
          w2 = e(c[0], c[1], px, py) / area;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) blend(t, x, y, colour, alpha);
      }
  }
}

/** A stroke of width `lw` px along a polyline in pixels, its edge antialiased (canvas 2D lines). */
export function stroke(
  t: Tile,
  pts: [number, number][],
  lw: number,
  colour: V3,
): void {
  const r = lw / 2;
  for (let s = 0; s + 1 < pts.length; s++) {
    const [ax, ay] = pts[s],
      [bx, by] = pts[s + 1];
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
    const x1 = Math.min(t.w - 1, Math.ceil(Math.max(ax, bx) + r + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
    const y1 = Math.min(t.h - 1, Math.ceil(Math.max(ay, by) + r + 1));
    const dx = bx - ax,
      dy = by - ay;
    const L2 = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - ax,
          py = y + 0.5 - ay;
        // butt caps: only the stretch between the two ends
        const u = L2 ? (px * dx + py * dy) / L2 : 0;
        if (u < 0 || u > 1) continue;
        const d = L2
          ? Math.abs(px * dy - py * dx) / Math.sqrt(L2)
          : Math.sqrt(px * px + py * py);
        blend(t, x, y, colour, Math.min(1, Math.max(0, r + 0.5 - d)));
      }
  }
}

const MARK_FILL = hexRgb("#ffffff");
const MARK_TEXT = hexRgb("#111111");
export const FAULT = hexRgb("#ff2a2a");
const WHITE = hexRgb("#ffffff");

/** A numbered disc (studio.js `markDisc`): radius 14, a 2 px dark ring, the number in bold. */
export function markDisc(
  t: Tile,
  cx: number,
  cy: number,
  n: number,
  colour?: V3,
): void {
  const fill = colour ?? MARK_FILL;
  const R = 14;
  for (let y = Math.floor(cy - R - 2); y <= cy + R + 2; y++)
    for (let x = Math.floor(cx - R - 2); x <= cx + R + 2; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      blend(t, x, y, fill, Math.min(1, Math.max(0, R + 0.5 - d)));
      blend(
        t,
        x,
        y,
        MARK_TEXT,
        Math.min(1, Math.max(0, 1.5 - Math.abs(d - R))),
      );
    }
  const ink = colour === FAULT ? WHITE : MARK_TEXT;
  // 14 px capitals at full weight: at 11 px and 0.7 an 8 read close to a 0
  const p = vfontPixels(String(n), 14, { weight: 0.55 });
  const left = Math.round(cx - p.width / 2);
  const top = Math.round(cy + 7 - p.baseline);
  for (let j = 0; j < p.height; j++)
    for (let i = 0; i < p.width; i++)
      blend(t, left + i, top + j, ink, p.mask[j * p.width + i]);
}

export type FitNumbers = {
  n: number;
  rgb: number[];
  mean: number;
  sd: number;
  p10: number;
  p50: number;
  p90: number;
};

/** studio.js `fitStats`: colour numbers of the pixels well inside the stated regions. */
export function fitStats(
  ids: Uint32Array,
  px: Uint8Array,
  w: number,
  h: number,
  entries: { ids: number[] }[],
): FitNumbers[] {
  return entries.map((e) => {
    const want = new Set(e.ids.map((r) => r + 1));
    const hist = new Uint32Array(256);
    let n = 0,
      sr = 0,
      sg = 0,
      sb = 0,
      sl = 0,
      sl2 = 0;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (
          !want.has(ids[i]) ||
          !want.has(ids[i - 1]) ||
          !want.has(ids[i + 1]) ||
          !want.has(ids[i - w]) ||
          !want.has(ids[i + w])
        )
          continue;
        const r = px[i * 4],
          g = px[i * 4 + 1],
          b = px[i * 4 + 2];
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        n++;
        sr += r;
        sg += g;
        sb += b;
        sl += l;
        sl2 += l * l;
        hist[Math.min(255, Math.round(l))]++;
      }
    const pc = (f: number) => {
      let acc = 0;
      const at = f * (n - 1);
      for (let k = 0; k < 256; k++) {
        acc += hist[k];
        if (acc > at) return k;
      }
      return 255;
    };
    const mean = n ? sl / n : 0;
    return {
      n,
      rgb: n ? [sr / n, sg / n, sb / n] : [0, 0, 0],
      mean,
      sd: n ? Math.sqrt(Math.max(0, sl2 / n - mean * mean)) : 0,
      p10: n ? pc(0.1) : 0,
      p50: n ? pc(0.5) : 0,
      p90: n ? pc(0.9) : 0,
    };
  });
}

/** studio.js region discs: one per visible region (30 px or more), on its pixel nearest its
 *  centre, preferring pixels 6 px inside it. */
export function regionSpots(
  ids: Uint32Array,
  w: number,
  want: Map<number, number>,
): { n: number; x: number; y: number }[] {
  type A = {
    n: number;
    sx: number;
    sy: number;
    mx: number;
    my: number;
    best: number;
    bd: number;
  };
  const acc = new Map<number, A>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (!want.has(id)) continue;
    let a = acc.get(id);
    if (!a)
      acc.set(
        id,
        (a = { n: 0, sx: 0, sy: 0, mx: 0, my: 0, best: -1, bd: Infinity }),
      );
    a.n++;
    a.sx += i % w;
    a.sy += (i / w) | 0;
  }
  for (const a of acc.values()) {
    a.mx = a.sx / a.n;
    a.my = a.sy / a.n;
  }
  for (let i = 0; i < ids.length; i++) {
    const a = acc.get(ids[i]);
    if (!a || a.n < 30) continue;
    const id = ids[i];
    const px = i % w,
      py = (i / w) | 0;
    const inside =
      ids[i - 6] === id &&
      ids[i + 6] === id &&
      ids[i - 6 * w] === id &&
      ids[i + 6 * w] === id;
    const d = (px - a.mx) ** 2 + (py - a.my) ** 2 + (inside ? 0 : 1e6);
    if (d < a.bd) {
      a.bd = d;
      a.best = i;
    }
  }
  const out: { n: number; x: number; y: number }[] = [];
  for (const [id, a] of acc) {
    if (a.n < 30) continue;
    out.push({ n: want.get(id)!, x: a.best % w, y: (a.best / w) | 0 });
  }
  return out;
}
