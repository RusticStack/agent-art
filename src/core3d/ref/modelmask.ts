// Masks proposed by the picture models: the subject's cut-out and the part under a box or points.
// A mask is a candidate, never an accepted outline: it is drawn over the picture for the agent and
// stored with who made it ("model <name>"). Its border becomes an outline only through `shape`
// with `from_mask`, which the agent accepts by looking.
import type { Raster, Rect } from "../backends/picture.ts";
import { renderCrop } from "../backends/picture.ts";
import type {
  ModelRun,
  PartPrompt,
  PictureModelSet,
} from "../backends/segment.ts";
import { maskLoops, type ByteMask, type Loop } from "./maskborder.ts";
import type { Pt } from "./contour.ts";

export type Box = [number, number, number, number];

export type MaskRun = ModelRun & { runMs: number; score?: number };

function crop(r: Raster, rect: Rect): Raster {
  const c = r.channels;
  const data = new Uint8Array(rect.w * rect.h * c);
  for (let y = 0; y < rect.h; y++) {
    const src = ((rect.y + y) * r.width + rect.x) * c;
    data.set(r.data.subarray(src, src + rect.w * c), y * rect.w * c);
  }
  return { width: rect.w, height: rect.h, channels: c, data };
}

/** Box grown by `frac` of its size (at least `min` px), inside the picture. */
export function grownRect(
  b: Box,
  frac: number,
  min: number,
  W: number,
  H: number,
): Rect {
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  const px = Math.max(min, frac * w);
  const py = Math.max(min, frac * h);
  const x0 = Math.max(0, Math.floor(b[0] - px));
  const y0 = Math.max(0, Math.floor(b[1] - py));
  const x1 = Math.min(W, Math.ceil(b[2] + px));
  const y1 = Math.min(H, Math.ceil(b[3] + py));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Check a box [x0, y0, x1, y1] against the picture; ordered corners. */
export function checkBox(v: unknown, W: number, H: number): Box {
  if (
    !Array.isArray(v) ||
    v.length !== 4 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new Error("box must be [x0, y0, x1, y1] in picture pixels");
  const b: Box = [
    Math.max(0, Math.min(v[0], v[2])),
    Math.max(0, Math.min(v[1], v[3])),
    Math.min(W, Math.max(v[0], v[2])),
    Math.min(H, Math.max(v[1], v[3])),
  ];
  if (b[2] - b[0] < 4 || b[3] - b[1] < 4)
    throw new Error(
      `box ${JSON.stringify(v)} is under 4 px wide or high inside the picture (${W} x ${H} px)`,
    );
  return b;
}

/** Connected parts of a mask (4-neighbour, over half coverage): label per pixel, sizes. */
function components(m: ByteMask): { label: Int32Array; sizes: number[] } {
  const { width: w, height: h, a } = m;
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (a[s] <= 127 || label[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop() as number;
      n++;
      const x = i % w;
      const y = (i / w) | 0;
      if (x > 0 && a[i - 1] > 127 && label[i - 1] < 0) {
        label[i - 1] = id;
        stack.push(i - 1);
      }
      if (x < w - 1 && a[i + 1] > 127 && label[i + 1] < 0) {
        label[i + 1] = id;
        stack.push(i + 1);
      }
      if (y > 0 && a[i - w] > 127 && label[i - w] < 0) {
        label[i - w] = id;
        stack.push(i - w);
      }
      if (y < h - 1 && a[i + w] > 127 && label[i + w] < 0) {
        label[i + w] = id;
        stack.push(i + w);
      }
    }
    sizes.push(n);
  }
  return { label, sizes };
}

/**
 * Keep the subject: parts under an inside point, else parts of at least `share` of the largest;
 * parts under an outside point go. Soft coverage is kept on the kept parts' borders.
 */
export function keepSubject(
  m: ByteMask,
  inside: Pt[] = [],
  outside: Pt[] = [],
  share = 0.03,
): { mask: ByteMask; dropped: number } {
  const { label, sizes } = components(m);
  const { width: w, height: h, a } = m;
  const at = (p: Pt) => {
    const x = Math.max(0, Math.min(w - 1, Math.floor(p[0])));
    const y = Math.max(0, Math.min(h - 1, Math.floor(p[1])));
    return label[y * w + x];
  };
  const keep = new Set<number>();
  const drop = new Set<number>();
  for (const p of outside) if (at(p) >= 0) drop.add(at(p));
  for (const p of inside) if (at(p) >= 0) keep.add(at(p));
  if (!keep.size) {
    const big = Math.max(0, ...sizes);
    sizes.forEach((s, i) => {
      if (s >= share * big) keep.add(i);
    });
  }
  for (const d of drop) keep.delete(d);
  const out = new Uint8Array(w * h);
  // a pixel under half coverage belongs to the kept part next to it (its soft border)
  for (let i = 0; i < w * h; i++) {
    const l = label[i];
    if (l >= 0) {
      if (keep.has(l)) out[i] = a[i];
      continue;
    }
    if (a[i] === 0) continue;
    const x = i % w;
    const y = (i / w) | 0;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++)
      for (let dx = -1; dx <= 1 && !near; dx++) {
        const X = x + dx;
        const Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const L = label[Y * w + X];
        if (L >= 0 && keep.has(L)) near = true;
      }
    if (near) out[i] = a[i];
  }
  return {
    mask: { width: w, height: h, a: out },
    dropped: sizes.length - keep.size,
  };
}

/** The subject's cut-out over the whole picture, from the box's neighbourhood (or the whole picture). */
export async function cutoutMask(
  models: PictureModelSet,
  pic: Raster,
  o: { box?: Box; inside?: Pt[]; outside?: Pt[] },
): Promise<{ mask: ByteMask; run: MaskRun; dropped: number }> {
  const W = pic.width;
  const H = pic.height;
  const rect: Rect = o.box
    ? grownRect(o.box, 0.08, 16, W, H)
    : { x: 0, y: 0, w: W, h: H };
  const res = await models.cutout(crop(pic, rect));
  const full = new Uint8Array(W * H);
  const b = o.box ?? [0, 0, W, H];
  for (let y = 0; y < rect.h; y++)
    for (let x = 0; x < rect.w; x++) {
      const X = rect.x + x;
      const Y = rect.y + y;
      if (X < b[0] || Y < b[1] || X >= b[2] || Y >= b[3]) continue;
      full[Y * W + X] = res.alpha[y * rect.w + x];
    }
  const k = keepSubject({ width: W, height: H, a: full }, o.inside, o.outside);
  return {
    mask: k.mask,
    dropped: k.dropped,
    run: {
      model: res.model,
      device: res.device,
      loadMs: res.loadMs,
      encodeMs: res.encodeMs,
      runMs: res.ms,
    },
  };
}

/** The part under a box and/or points, over the whole picture. */
export async function partMask(
  models: PictureModelSet,
  pic: Raster,
  pictureKey: string,
  o: { box?: Box; inside?: Pt[]; outside?: Pt[] },
): Promise<{ mask: ByteMask; run: MaskRun }> {
  const W = pic.width;
  const H = pic.height;
  const pts = [...(o.inside ?? []), ...(o.outside ?? [])];
  // a box well inside the picture is encoded from a crop round it, for a finer mask
  let rect: Rect = { x: 0, y: 0, w: W, h: H };
  if (o.box) {
    const all: Box = [...o.box];
    for (const p of pts) {
      all[0] = Math.min(all[0], p[0]);
      all[1] = Math.min(all[1], p[1]);
      all[2] = Math.max(all[2], p[0]);
      all[3] = Math.max(all[3], p[1]);
    }
    const g = grownRect(all, 0.3, 32, W, H);
    if (g.w * g.h < 0.5 * W * H) rect = g;
  }
  const shift = (p: Pt): Pt => [p[0] - rect.x, p[1] - rect.y];
  const prompt: PartPrompt = {};
  if (o.box)
    prompt.box = [
      o.box[0] - rect.x,
      o.box[1] - rect.y,
      o.box[2] - rect.x,
      o.box[3] - rect.y,
    ];
  const P: [number, number, number][] = [
    ...(o.inside ?? []).map(
      (p) => [...shift(p), 1] as [number, number, number],
    ),
    ...(o.outside ?? []).map(
      (p) => [...shift(p), 0] as [number, number, number],
    ),
  ];
  if (P.length) prompt.points = P;
  const key = `${pictureKey}#${rect.x},${rect.y},${rect.w},${rect.h}`;
  let res = await models.part(key, crop(pic, rect), prompt);
  if (!o.box) {
    // points only: once the part's size is known, encode again from a crop round it (finer mask)
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < res.mask.length; i++)
      if (res.mask[i]) {
        const x = i % W;
        const y = (i / W) | 0;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    if (x1 >= x0) {
      const all: Box = [x0, y0, x1 + 1, y1 + 1];
      for (const p of pts) {
        all[0] = Math.min(all[0], p[0]);
        all[1] = Math.min(all[1], p[1]);
        all[2] = Math.max(all[2], p[0]);
        all[3] = Math.max(all[3], p[1]);
      }
      const g = grownRect(all, 0.4, 32, W, H);
      if (g.w * g.h < 0.25 * W * H) {
        const first = res;
        rect = g;
        const P2 = P.map(
          (q) =>
            [q[0] - rect.x, q[1] - rect.y, q[2]] as [number, number, number],
        );
        res = await models.part(
          `${pictureKey}#${rect.x},${rect.y},${rect.w},${rect.h}`,
          crop(pic, rect),
          { points: P2 },
        );
        res = {
          ...res,
          loadMs: first.loadMs + res.loadMs,
          encodeMs: first.encodeMs + res.encodeMs,
          ms: first.ms + res.ms,
        };
      }
    }
  }
  const full = new Uint8Array(W * H);
  for (let y = 0; y < rect.h; y++)
    full.set(
      res.mask.subarray(y * rect.w, (y + 1) * rect.w),
      (rect.y + y) * W + rect.x,
    );
  // the model's mask is coarse: drop specks under 0.5 % of the part
  const k = keepSubject({ width: W, height: H, a: full }, o.inside, [], 0.005);
  return {
    mask: k.mask,
    run: {
      model: res.model,
      device: res.device,
      loadMs: res.loadMs,
      encodeMs: res.encodeMs,
      runMs: res.ms,
      score: Math.round(res.score * 1000) / 1000,
    },
  };
}

/** Area (px over half coverage) and bounds [x, y, w, h] of a mask. */
export function maskStats(m: ByteMask): {
  area: number;
  bounds: [number, number, number, number];
} {
  let area = 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < m.a.length; i++) {
    if (m.a[i] <= 127) continue;
    area++;
    const x = i % m.width;
    const y = (i / m.width) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (!area) return { area: 0, bounds: [0, 0, 0, 0] };
  return { area, bounds: [x0, y0, x1 - x0 + 1, y1 - y0 + 1] };
}

/** Loops named for replies: "outer" (largest), "outer2"..., "hole1"... by size. */
export function namedLoops(loops: Loop[]): { name: string; loop: Loop }[] {
  let o = 0;
  let h = 0;
  return loops.map((loop) => ({
    name: loop.hole ? `hole${++h}` : ++o === 1 ? "outer" : `outer${o}`,
    loop,
  }));
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The mask's border over the picture: inside tinted, outer loops cyan, holes magenta, each loop
 * named at its first point; prompt box and points drawn. Returns the zoom used.
 */
export async function drawMask(
  picture: string,
  W: number,
  H: number,
  m: ByteMask,
  title: string,
  out: string,
  prompt: { box?: Box; inside?: Pt[]; outside?: Pt[] } = {},
  maxPx = 1400,
): Promise<{ zoom: number; rect: Rect }> {
  const loops = namedLoops(maskLoops(m));
  const st = maskStats(m);
  let b = st.bounds;
  if (prompt.box)
    b = [
      Math.min(b[0], prompt.box[0]),
      Math.min(b[1], prompt.box[1]),
      Math.max(b[0] + b[2], prompt.box[2]) - Math.min(b[0], prompt.box[0]),
      Math.max(b[1] + b[3], prompt.box[3]) - Math.min(b[1], prompt.box[1]),
    ];
  if (!st.area && !prompt.box) b = [0, 0, W, H];
  const pad = Math.max(12, 0.05 * Math.max(b[2], b[3]));
  const x0 = Math.max(0, Math.floor(b[0] - pad));
  const y0 = Math.max(0, Math.floor(b[1] - pad));
  const rect: Rect = {
    x: x0,
    y: y0,
    w: Math.min(W, Math.ceil(b[0] + b[2] + pad)) - x0,
    h: Math.min(H, Math.ceil(b[1] + b[3] + pad)) - y0,
  };
  const zoom = Math.max(0.25, Math.min(8, maxPx / Math.max(rect.w, rect.h)));
  const margin = { left: 0, top: 28 };
  const X = (x: number) => ((x - rect.x) * zoom + margin.left).toFixed(1);
  const Y = (y: number) => ((y - rect.y) * zoom + margin.top).toFixed(1);
  const path = (pts: Pt[]) =>
    `M${pts.map((p) => `${X(p[0])},${Y(p[1])}`).join("L")}Z`;
  const parts: string[] = [];
  const all = loops.map((l) => path(l.loop.pts)).join("");
  parts.push(
    `<path d="${all}" fill="rgba(60,200,255,0.18)" fill-rule="evenodd" stroke="none"/>`,
  );
  for (const { name, loop } of loops) {
    const col = loop.hole ? "#ff4fd8" : "#36e0ff";
    parts.push(
      `<path d="${path(loop.pts)}" fill="none" stroke="#000" stroke-width="3.5" stroke-opacity="0.6"/>`,
      `<path d="${path(loop.pts)}" fill="none" stroke="${col}" stroke-width="1.6"/>`,
    );
    const p = loop.pts[0];
    parts.push(
      `<text x="${X(p[0])}" y="${Y(p[1])}" font-family="sans-serif" font-size="14" fill="${col}" stroke="#000" stroke-width="3" paint-order="stroke">${name}</text>`,
    );
  }
  if (prompt.box) {
    const q = prompt.box;
    parts.push(
      `<rect x="${X(q[0])}" y="${Y(q[1])}" width="${((q[2] - q[0]) * zoom).toFixed(1)}" height="${((q[3] - q[1]) * zoom).toFixed(1)}" fill="none" stroke="#ffd84a" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    );
  }
  for (const p of prompt.inside ?? [])
    parts.push(
      `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="6" fill="#3cff6a" stroke="#000" stroke-width="2"/>`,
    );
  for (const p of prompt.outside ?? [])
    parts.push(
      `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="6" fill="#ff3c3c" stroke="#000" stroke-width="2"/>`,
    );
  const OW = Math.round(rect.w * zoom) + margin.left;
  const OH = Math.round(rect.h * zoom) + margin.top;
  parts.push(
    `<text x="6" y="19" font-family="sans-serif" font-size="15" fill="#eee">${esc(title)}</text>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${OW}" height="${OH}">${parts.join("")}</svg>`;
  await renderCrop(picture, rect, zoom, margin, svg, out, true);
  return { zoom, rect };
}
