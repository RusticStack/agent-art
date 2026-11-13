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
    s += `<line x1="${x}" y1="${MARGIN.top - 6}" x2="${x}" y2="${H}" stroke="#00e5ff" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="2 6"/>`;
    s += label(Number(x) + 2, 14, String(gx), "#ffffff", 12);
  }
  for (
    let gy = Math.ceil(rect.y / step) * step;
    gy <= rect.y + rect.h;
    gy += step
  ) {
    const y = Y(v, gy);
    s += `<line x1="${MARGIN.left - 6}" y1="${y}" x2="${W}" y2="${y}" stroke="#00e5ff" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="2 6"/>`;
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
): string {
  if (!pts.length) return "";
  const d =
    pts.map((p, i) => `${i ? "L" : "M"}${X(v, p[0])},${Y(v, p[1])}`).join("") +
    (closed ? "Z" : "");
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round"/>`;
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
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  lines.forEach((pts, k) => {
    s += path(v, pts, closed, "#000", 3.2);
    s += path(v, pts, closed, COLOURS[k % COLOURS.length], 1.6);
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

export async function drawOverlay(
  picture: string,
  rect: Rect,
  zoom: number,
  rough: Pt[],
  segs: Segment[],
  closed: boolean,
  out: string,
): Promise<{ width: number; height: number }> {
  const v = { rect, zoom };
  let s = open(v) + grid(v);
  const pts = sampleSegments(segs, 0.5);
  s += path(v, pts, false, "#000", 2.6);
  segs.forEach((g, k) => {
    s += path(
      v,
      sampleSegments([g], 0.5),
      false,
      k % 2 ? "#ff2bd6" : "#00ff6a",
      1.2,
    );
  });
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
