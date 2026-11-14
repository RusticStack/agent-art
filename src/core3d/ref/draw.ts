// Pictures for the agent: a crop with a grid in the picture's own pixels, candidate contours,
// and a fitted outline. Everything is drawn as SVG over the scaled crop.
import { renderCrop, type Rect } from "../backends/picture.ts";
import type { Pt } from "./contour.ts";
import { sampleSegments, type Segment } from "./fit.ts";

export const COLOURS = [
  "#ff3b30",
  "#34c759",
  "#0a84ff",
  "#ffcc00",
  "#ff2bd6",
  "#00e5ff",
  "#ff9500",
  "#bf5af2",
];

const MARGIN = { left: 46, top: 20 };

type View = { rect: Rect; zoom: number };

const X = (v: View, x: number) =>
  ((x - v.rect.x) * v.zoom + MARGIN.left).toFixed(1);
const Y = (v: View, y: number) =>
  ((y - v.rect.y) * v.zoom + MARGIN.top).toFixed(1);

function label(
  x: number | string,
  y: number | string,
  text: string,
  fill: string,
  size = 13,
): string {
  return `<text x="${x}" y="${y}" font-size="${size}" font-family="monospace" font-weight="bold" fill="${fill}" stroke="#000" stroke-width="3" paint-order="stroke">${text}</text>`;
}

/** Grid lines (thin, dashed, faint) and labels in the margins, in picture pixels. */
function grid(v: View): string {
  const { rect, zoom } = v;
  const target = 70 / zoom;
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
  const step = steps.find((s) => s >= target) ?? 1000;
  let s = "";
  const W = rect.w * zoom + MARGIN.left;
  const H = rect.h * zoom + MARGIN.top;
  for (
    let gx = Math.ceil(rect.x / step) * step;
    gx <= rect.x + rect.w;
    gx += step
  ) {
    const x = X(v, gx);
    s += `<line x1="${x}" y1="${MARGIN.top - 6}" x2="${x}" y2="${H}" stroke="#00e5ff" stroke-opacity="0.7" stroke-width="1" stroke-dasharray="3 5"/>`;
    s += label(Number(x) + 2, 14, String(gx), "#ffffff", 12);
  }
  for (
    let gy = Math.ceil(rect.y / step) * step;
    gy <= rect.y + rect.h;
    gy += step
  ) {
    const y = Y(v, gy);
    s += `<line x1="${MARGIN.left - 6}" y1="${y}" x2="${W}" y2="${y}" stroke="#00e5ff" stroke-opacity="0.7" stroke-width="1" stroke-dasharray="3 5"/>`;
    s += label(2, Number(y) + 4, String(gy), "#ffffff", 12);
  }
  return s;
}

function open(v: View): string {
  const W = Math.round(v.rect.w * v.zoom) + MARGIN.left;
  const H = Math.round(v.rect.h * v.zoom) + MARGIN.top;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`;
}

function path(
  v: View,
  pts: Pt[],
  closed: boolean,
  colour: string,
  width: number,
  dash = "",
): string {
  if (!pts.length) return "";
  const d =
    pts.map((p, i) => `${i ? "L" : "M"}${X(v, p[0])},${Y(v, p[1])}`).join("") +
    (closed ? "Z" : "");
  const da = dash ? ` stroke-dasharray="${dash}"` : "";
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round"${da}/>`;
}

/** Split a path into runs of equal flag (1 seen, 0 bridged); each run shares its end point with the next. */
function runs(
  pts: Pt[],
  flags: ArrayLike<number> | undefined,
  closed: boolean,
): { pts: Pt[]; seen: boolean }[] {
  if (!flags) return [{ pts: closed ? pts.concat([pts[0]]) : pts, seen: true }];
  const all = closed ? pts.concat([pts[0]]) : pts;
  const f = (i: number) => flags[i % pts.length] === 1;
  const out: { pts: Pt[]; seen: boolean }[] = [];
  let cur = { pts: [all[0]], seen: f(0) };
  for (let i = 1; i < all.length; i++) {
    cur.pts.push(all[i]);
    if (f(i) !== cur.seen) {
      out.push(cur);
      cur = { pts: [all[i]], seen: f(i) };
    }
  }
  if (cur.pts.length > 1) out.push(cur);
  return out;
}

/** A numbered warning mark (a ring and a label), for jumps between contours. */
function warnMark(v: View, p: Pt, text: string): string {
  const x = Number(X(v, p[0]));
  const y = Number(Y(v, p[1]));
  return (
    `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="#000" stroke-width="4"/><circle cx="${x}" cy="${y}" r="9" fill="none" stroke="#ff9500" stroke-width="2"/>` +
    label(x + 10, y + 16, text, "#ff9500", 12)
  );
}

function roughMarks(v: View, rough: Pt[]): string {
  let s = "";
  rough.forEach((p, i) => {
    const x = Number(X(v, p[0]));
    const y = Number(Y(v, p[1]));
    s += `<path d="M${x - 5},${y}L${x + 5},${y}M${x},${y - 5}L${x},${y + 5}" stroke="#000" stroke-width="3"/><path d="M${x - 5},${y}L${x + 5},${y}M${x},${y - 5}L${x},${y + 5}" stroke="#ffe600" stroke-width="1.2"/>`;
    s += label(x + 6, y - 6, `P${i}`, "#ffe600", 12);
  });
  return s;
}

/** Clamp a rectangle to the picture. */
export function clampRect(r: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.min(width - 1, Math.floor(r.x)));
  const y = Math.max(0, Math.min(height - 1, Math.floor(r.y)));
  const w = Math.max(1, Math.min(width - x, Math.ceil(r.w)));
  const h = Math.max(1, Math.min(height - y, Math.ceil(r.h)));
  return { x, y, w, h };
}

/** Bounding rectangle of points plus a pad. */
export function boundsOf(pts: Pt[], pad: number): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return {
    x: x0 - pad,
    y: y0 - pad,
    w: x1 - x0 + 2 * pad,
    h: y1 - y0 + 2 * pad,
  };
}

export async function drawCrop(
  picture: string,
  rect: Rect,
  zoom: number,
  out: string,
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  return renderCrop(
    picture,
    rect,
    zoom,
    MARGIN,
    open(v) + grid(v) + "</svg>",
    out,
  );
}

export async function drawCandidates(
  picture: string,
  rect: Rect,
  zoom: number,
  rough: Pt[],
  lines: Pt[][],
  closed: boolean,
  out: string,
  seen?: ArrayLike<number>[],
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  // seen stretches solid, bridged stretches (no edge found) dashed
  lines.forEach((pts, k) => {
    for (const r of runs(pts, seen?.[k], closed)) {
      s += path(v, r.pts, false, "#000", 3.2, r.seen ? "" : "4 6");
      s += path(
        v,
        r.pts,
        false,
        COLOURS[k % COLOURS.length],
        1.6,
        r.seen ? "" : "4 6",
      );
    }
  });
  lines.forEach((pts, k) => {
    for (const f of [0.08, 0.42, 0.75]) {
      const p = pts[Math.floor(f * (pts.length - 1) + k * 3) % pts.length];
      s += label(
        Number(X(v, p[0])) + 3,
        Number(Y(v, p[1])) - 3,
        String(k + 1),
        COLOURS[k % COLOURS.length],
        15,
      );
    }
  });
  s += roughMarks(v, rough);
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}

/** One side of a stated outline for the overlay. */
export type StatedSideDraw = {
  label: string;
  segs: Segment[];
  seen: boolean;
  /** Other edges found along the side, each with its label ("3.2" = side 3, edge 2). */
  others: { pts: Pt[]; label: string }[];
};

/**
 * A stated outline fitted per side: fitted sides solid, sides not seen dashed, corner rounds
 * white, the other edges found thin and numbered, the stated corners as P marks.
 */
export async function drawStated(
  picture: string,
  rect: Rect,
  zoom: number,
  stated: Pt[],
  sides: StatedSideDraw[],
  rounds: Segment[],
  out: string,
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  for (const sd of sides)
    sd.others.forEach((o, k) => {
      const c = COLOURS[(k + 2) % COLOURS.length];
      s += path(v, o.pts, false, "#000", 2, "");
      s += path(v, o.pts, false, c, 0.9, "");
      const p =
        o.pts[Math.floor(o.pts.length * (0.3 + 0.15 * (k % 3)))] ?? o.pts[0];
      if (p)
        s += label(
          Number(X(v, p[0])) + 3,
          Number(Y(v, p[1])) - 3,
          o.label,
          c,
          11,
        );
    });
  for (const g of rounds) {
    s += path(v, sampleSegments([g], 0.5), false, "#000", 2.6);
    s += path(v, sampleSegments([g], 0.5), false, "#ffffff", 1.2);
  }
  sides.forEach((sd, k) => {
    const colour = !sd.seen ? "#ffe600" : k % 2 ? "#ff2bd6" : "#00ff6a";
    const dash = sd.seen ? "" : "5 5";
    for (const g of sd.segs) {
      s += path(v, sampleSegments([g], 0.5), false, "#000", 2.6, dash);
      s += path(v, sampleSegments([g], 0.5), false, colour, 1.2, dash);
    }
    const m = sampleSegments(sd.segs, 0.5);
    const p = m[m.length >> 1];
    if (p)
      s += label(
        Number(X(v, p[0])) + 4,
        Number(Y(v, p[1])) + 14,
        sd.label,
        colour,
        13,
      );
  });
  s += roughMarks(v, stated);
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}

export async function drawOverlay(
  picture: string,
  rect: Rect,
  zoom: number,
  rough: Pt[],
  segs: Segment[],
  closed: boolean,
  out: string,
  marks: { bridged?: boolean[]; jumps?: { at: Pt; text: string }[] } = {},
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  segs.forEach((g, k) => {
    const dash = marks.bridged?.[k] ? "4 6" : "";
    s += path(v, sampleSegments([g], 0.5), false, "#000", 2.6, dash);
  });
  segs.forEach((g, k) => {
    s += path(
      v,
      sampleSegments([g], 0.5),
      false,
      k % 2 ? "#ff2bd6" : "#00ff6a",
      1.2,
      marks.bridged?.[k] ? "4 6" : "",
    );
  });
  for (const j of marks.jumps ?? []) s += warnMark(v, j.at, j.text);
  segs.forEach((g, k) => {
    const x = Number(X(v, g.from[0]));
    const y = Number(Y(v, g.from[1]));
    s += `<circle cx="${x}" cy="${y}" r="2.5" fill="#fff" stroke="#000"/>`;
    const m = sampleSegments([g], 0.5);
    const p = m[m.length >> 1];
    s += label(
      Number(X(v, p[0])) + 4,
      Number(Y(v, p[1])) + 14,
      `S${k + 1}`,
      k % 2 ? "#ff2bd6" : "#00ff6a",
      12,
    );
  });
  s += roughMarks(v, rough);
  void closed;
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}

/**
 * A fair outline over its trace: the trace thin and dashed in orange, the fair line in cyan, its
 * corners as numbered white rings (C1, C2, ...), the largest distance from the trace ringed in red.
 */
export async function drawFair(
  picture: string,
  rect: Rect,
  zoom: number,
  trace: Pt[],
  fair: Pt[],
  closed: boolean,
  corners: Pt[],
  worst: Pt,
  out: string,
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  s += path(v, trace, closed, "#000", 3);
  s += path(v, trace, closed, "#ff9500", 1.4, "5 3");
  s += path(v, fair, closed, "#000", 3.4);
  s += path(v, fair, closed, "#00e5ff", 1.8);
  corners.forEach((c, k) => {
    const x = Number(X(v, c[0]));
    const y = Number(Y(v, c[1]));
    s += `<circle cx="${x}" cy="${y}" r="6" fill="none" stroke="#000" stroke-width="3.5"/><circle cx="${x}" cy="${y}" r="6" fill="none" stroke="#fff" stroke-width="1.6"/>`;
    s += label(x + 8, y - 8, `C${k + 1}`, "#ffffff", 12);
  });
  s += warnMark(v, worst, "largest");
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}

/**
 * The line store's lines over a crop, each with its number at its middle: `strong` in yellow,
 * `weak` (not chosen, or under the length) in cyan and thinner, `ignored` grey.
 */
export async function drawStoreLines(
  picture: string,
  rect: Rect,
  zoom: number,
  strong: { n: number; a: Pt; b: Pt }[],
  weak: { n: number; a: Pt; b: Pt }[],
  ignored: { n: number; a: Pt; b: Pt }[],
  out: string,
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  const draw = (
    ls: { n: number; a: Pt; b: Pt }[],
    col: string,
    w: number,
    dash: string,
  ) => {
    for (const l of ls) {
      s += path(v, [l.a, l.b], false, "#000", w + 2, dash);
      s += path(v, [l.a, l.b], false, col, w, dash);
    }
    for (const l of ls) {
      const m: Pt = [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2];
      s += label(
        Number(X(v, m[0])) + 2,
        Number(Y(v, m[1])) - 2,
        String(l.n),
        col,
        11,
      );
    }
  };
  draw(ignored, "#9a9a9a", 1, "3 3");
  draw(weak, "#36e0ff", 1.2, "");
  draw(strong, "#ffd84a", 1.8, "");
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}

/** Numbered mark candidates: corners (rings) and straight edges (lines with their number), and a twin line. */
/** Per-edge and per-corner styles of a facet graph picture (edge index from 0; corner number from 1). */
export type GraphStyle = {
  edge?: (k: number) => { colour: string; tag: string; dash?: string };
  corner?: (n: number) => { colour: string; tag?: string };
  /** Face numbers at their middles. */
  faces?: { name: string; at: Pt }[];
  /** Extra corners drawn as rings (a twin graph's), with their names. */
  extra?: { name: string; at: Pt; colour: string }[];
  /** Extra edges (a twin graph's). */
  extraEdges?: { a: Pt; b: Pt; colour: string; tag: string }[];
};

/**
 * A proposed facet graph over its crop: edges yellow (dangling ones magenta, with the line number)
 * or coloured by `style`, other picture lines in the region grey, corners numbered (red unless
 * styled).
 */
export async function drawFacetGraph(
  picture: string,
  rect: Rect,
  zoom: number,
  g: {
    corners: { n: number; at: Pt }[];
    edges: { a: number; b: number; line: number | null }[];
    dangling: number[];
  },
  others: { n: number; a: Pt; b: Pt }[],
  out: string,
  style: GraphStyle = {},
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  for (const l of others) s += path(v, [l.a, l.b], false, "#9a9a9a", 1, "3 3");
  const at = (n: number) => g.corners[n - 1].at;
  const edgeAt = (a: Pt, b: Pt, col: string, tag: string, dash = "") => {
    s += path(v, [a, b], false, "#000", 3.5, dash);
    s += path(v, [a, b], false, col, 1.6, dash);
    if (tag) {
      const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      s += label(Number(X(v, m[0])) + 2, Number(Y(v, m[1])) + 10, tag, col, 10);
    }
  };
  for (const e of style.extraEdges ?? []) edgeAt(e.a, e.b, e.colour, e.tag);
  g.edges.forEach((e, k) => {
    const dang = g.dangling.includes(e.a) || g.dangling.includes(e.b);
    const st = style.edge?.(k);
    const col = st?.colour ?? (dang ? "#ff2bd6" : "#ffd84a");
    edgeAt(
      at(e.a),
      at(e.b),
      col,
      st?.tag ?? (e.line !== null ? `L${e.line}` : ""),
      st?.dash ?? "",
    );
  });
  for (const f of style.faces ?? [])
    s += label(
      Number(X(v, f.at[0])) - 8,
      Number(Y(v, f.at[1])) + 4,
      f.name,
      "#ffffff",
      12,
    );
  const ring = (p: Pt, col: string, text: string) => {
    const x = Number(X(v, p[0]));
    const y = Number(Y(v, p[1]));
    s += `<circle cx="${x}" cy="${y}" r="5" fill="none" stroke="#000" stroke-width="3"/><circle cx="${x}" cy="${y}" r="5" fill="none" stroke="${col}" stroke-width="1.8"/>`;
    s += label(x + 6, y - 5, text, col, 12);
  };
  for (const c of style.extra ?? []) ring(c.at, c.colour, c.name);
  for (const c of g.corners) {
    const st = style.corner?.(c.n);
    ring(c.at, st?.colour ?? "#ff4040", st?.tag ?? `c${c.n}`);
  }
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}

export async function drawSuggest(
  picture: string,
  rect: Rect,
  zoom: number,
  corners: { n: number; at: Pt }[],
  edges: { n: number; a: Pt; b: Pt }[],
  out: string,
  twin?: { from: Pt; dir: Pt; near: number[] },
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  for (const e of edges) {
    s += path(v, [e.a, e.b], false, "#000", 3, "");
    s += path(v, [e.a, e.b], false, "#00e5ff", 1.2, "");
    const m: Pt = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
    s += label(
      Number(X(v, m[0])) + 2,
      Number(Y(v, m[1])) - 2,
      `e${e.n}`,
      "#00e5ff",
      11,
    );
  }
  if (twin) {
    const far = 4 * (rect.w + rect.h);
    const a: Pt = [
      twin.from[0] - twin.dir[0] * far,
      twin.from[1] - twin.dir[1] * far,
    ];
    const b: Pt = [
      twin.from[0] + twin.dir[0] * far,
      twin.from[1] + twin.dir[1] * far,
    ];
    s += path(v, [a, b], false, "#ff2bd6", 1.4, "6 4");
  }
  for (const c of corners) {
    const x = Number(X(v, c.at[0]));
    const y = Number(Y(v, c.at[1]));
    const hot = twin?.near.includes(c.n);
    const col = hot ? "#ff2bd6" : "#ffcc00";
    s += `<circle cx="${x}" cy="${y}" r="5" fill="none" stroke="#000" stroke-width="3"/><circle cx="${x}" cy="${y}" r="5" fill="none" stroke="${col}" stroke-width="1.5"/>`;
    s += label(x + 6, y - 5, String(c.n), col, 12);
  }
  return renderCrop(picture, rect, zoom, MARGIN, s + "</svg>", out);
}
