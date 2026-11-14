// Mark candidates from the picture's own edges: faceted art has straight, high-contrast chines,
// so corners (where straight edges meet) and the straight edges between them are found and
// numbered, and a mark is stated by number instead of by typed pixels. A twin's line: given a
// mark, the solved camera and the symmetry, the twin lies on the line through the mark toward the
// x vanishing point; the candidates near that line are listed.
// Coordinates are continuous picture pixels (pixel i covers [i, i + 1)).
import type { Raster } from "../backends/picture.ts";
import type { Basis } from "./campairs.ts";
import { gradient } from "./edges.ts";
import { junctions, straightLines } from "./lines.ts";
import type { Px } from "./symmetry.ts";

export type CornerCand = { n: number; at: Px; strength: number };
export type EdgeCand = {
  n: number;
  /** End points: corner numbers and positions. */
  a: Px;
  b: Px;
  from: number;
  to: number;
  /** Mean step across the edge, grey levels. */
  contrast: number;
};

/** The window [x, y, w, h] of a raster as its own raster. */
function window(
  r: Raster,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Raster {
  const c = r.channels;
  const data = new Uint8Array(w * h * c);
  for (let y = 0; y < h; y++)
    data.set(
      r.data.subarray(
        ((y0 + y) * r.width + x0) * c,
        ((y0 + y) * r.width + x0 + w) * c,
      ),
      y * w * c,
    );
  return { width: w, height: h, channels: c, data } as Raster;
}

/**
 * Corner and straight edge candidates in the rectangle [x, y, w, h] of the picture (whole picture
 * when absent): corners by the smaller eigenvalue of the gradient's structure tensor, kept apart by
 * `spacing` px, placed to a fraction of a pixel where the edges through them meet; edges are
 * pairs of corners joined by a straight line of strong gradient across it.
 */
export function suggest(
  r: Raster,
  rect?: [number, number, number, number],
  opts: {
    max?: number;
    spacing?: number;
    minEdge?: number;
    /** "facets": edges are the picture's straight borders (faint ones too), longest first. */
    kind?: "corners" | "facets";
    /** Facets: 1 (default) to 4 for fainter borders. */
    sensitivity?: number;
    /** Facets: shortest edge kept, px (default 12). */
    min_length?: number;
  } = {},
): { corners: CornerCand[]; edges: EdgeCand[] } {
  if (opts.kind === "facets" || opts.sensitivity !== undefined)
    return facetCandidates(r, rect, opts);
  const [rx, ry, rw, rh] = rect ?? [0, 0, r.width, r.height];
  const pad = 6;
  const x0 = Math.max(0, Math.floor(rx) - pad);
  const y0 = Math.max(0, Math.floor(ry) - pad);
  const x1 = Math.min(r.width, Math.ceil(rx + rw) + pad);
  const y1 = Math.min(r.height, Math.ceil(ry + rh) + pad);
  const W = x1 - x0;
  const H = y1 - y0;
  const G = gradient(window(r, x0, y0, W, H), 0.7);
  const gx = G.gx;
  const gy = G.gy;
  // structure tensor summed over a (2k+1)^2 window, by integral images
  const k = 2;
  const integ = (f: (i: number) => number) => {
    const I = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) {
        row += f(y * W + x);
        I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row;
      }
    }
    return (xa: number, ya: number, xb: number, yb: number) =>
      I[yb * (W + 1) + xb] -
      I[ya * (W + 1) + xb] -
      I[yb * (W + 1) + xa] +
      I[ya * (W + 1) + xa];
  };
  const Sxx = integ((i) => gx[i] * gx[i]);
  const Syy = integ((i) => gy[i] * gy[i]);
  const Sxy = integ((i) => gx[i] * gy[i]);
  const resp = new Float64Array(W * H);
  let top = 0;
  for (let y = k; y < H - k; y++)
    for (let x = k; x < W - k; x++) {
      const a = Sxx(x - k, y - k, x + k + 1, y + k + 1);
      const c = Syy(x - k, y - k, x + k + 1, y + k + 1);
      const b = Sxy(x - k, y - k, x + k + 1, y + k + 1);
      const l = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
      resp[y * W + x] = l;
      if (l > top) top = l;
    }
  const spacing = opts.spacing ?? 4;
  const peaks: { x: number; y: number; v: number }[] = [];
  for (let y = k; y < H - k; y++)
    for (let x = k; x < W - k; x++) {
      const v = resp[y * W + x];
      if (v < 0.004 * top) continue;
      let best = true;
      for (let dy = -spacing; dy <= spacing && best; dy++)
        for (let dx = -spacing; dx <= spacing; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H || (!dx && !dy)) continue;
          const u = resp[yy * W + xx];
          if (u > v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) {
            best = false;
            break;
          }
        }
      if (best) peaks.push({ x, y, v });
    }
  peaks.sort((a, b) => b.v - a.v);
  const max = opts.max ?? 80;
  // to a fraction of a pixel: the point where the edge lines of the window meet (least squares
  // over sum g g^T (p - q) = 0)
  const R = 4;
  const corners: { at: Px; v: number }[] = [];
  for (const p of peaks) {
    if (corners.length >= max) break;
    let cx = p.x + 0.5;
    let cy = p.y + 0.5;
    let ok = true;
    for (let it = 0; it < 6; it++) {
      let a = 0;
      let b = 0;
      let c = 0;
      let bx = 0;
      let by = 0;
      const ix = Math.round(cx - 0.5);
      const iy = Math.round(cy - 0.5);
      for (let y = iy - R; y <= iy + R; y++)
        for (let x = ix - R; x <= ix + R; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const u = gx[y * W + x];
          const v = gy[y * W + x];
          const qx = x + 0.5;
          const qy = y + 0.5;
          a += u * u;
          b += u * v;
          c += v * v;
          bx += u * u * qx + u * v * qy;
          by += u * v * qx + v * v * qy;
        }
      const det = a * c - b * b;
      if (!(Math.abs(det) > 1e-9 * (a * c + 1e-12))) {
        ok = false;
        break;
      }
      const nx = (c * bx - b * by) / det;
      const ny = (a * by - b * bx) / det;
      if (Math.hypot(nx - (p.x + 0.5), ny - (p.y + 0.5)) > R) {
        ok = false;
        break;
      }
      const moved = Math.hypot(nx - cx, ny - cy);
      cx = nx;
      cy = ny;
      if (moved < 0.01) break;
    }
    if (!ok) continue;
    const at: Px = [cx + x0, cy + y0];
    if (at[0] < rx || at[1] < ry || at[0] > rx + rw || at[1] > ry + rh)
      continue;
    if (corners.some((q) => Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) < 1.5))
      continue;
    corners.push({ at, v: p.v });
  }
  // numbered top to bottom, then left to right (rows of 20 px)
  corners.sort(
    (a, b) =>
      Math.floor(a.at[1] / 20) - Math.floor(b.at[1] / 20) || a.at[0] - b.at[0],
  );
  const out: CornerCand[] = corners.map((c, i) => ({
    n: i + 1,
    at: [Math.round(c.at[0] * 100) / 100, Math.round(c.at[1] * 100) / 100],
    strength: Math.round((100 * c.v) / (top || 1)),
  }));
  // straight edges: corner pairs with a strong gradient across the whole segment between them
  const mags: number[] = [];
  for (let i = 0; i < gx.length; i += 7) mags.push(Math.hypot(gx[i], gy[i]));
  mags.sort((a, b) => a - b);
  const strong = Math.max(4, mags[Math.floor(0.97 * (mags.length - 1))] * 0.35);
  const gAt = (px: number, py: number): [number, number] => {
    const x = Math.min(W - 1, Math.max(0, Math.round(px - x0 - 0.5)));
    const y = Math.min(H - 1, Math.max(0, Math.round(py - y0 - 0.5)));
    return [gx[y * W + x], gy[y * W + x]];
  };
  const minEdge = opts.minEdge ?? 8;
  const edges: EdgeCand[] = [];
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i].at;
      const b = out[j].at;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < minEdge) continue;
      const nx = -(b[1] - a[1]) / L;
      const ny = (b[0] - a[0]) / L;
      let hit = 0;
      let n = 0;
      let sum = 0;
      for (let s = 3; s <= L - 3; s += 1) {
        const px = a[0] + ((b[0] - a[0]) * s) / L;
        const py = a[1] + ((b[1] - a[1]) * s) / L;
        // the strongest gradient across the line within 1 px of it
        let g = 0;
        for (const o of [-1, 0, 1]) {
          const [u, v] = gAt(px + nx * o, py + ny * o);
          g = Math.max(g, Math.abs(u * nx + v * ny));
        }
        n++;
        sum += g;
        if (g >= strong) hit++;
      }
      if (n && hit / n >= 0.9)
        edges.push({
          n: 0,
          a,
          b,
          from: out[i].n,
          to: out[j].n,
          contrast: Math.round(sum / n),
        });
    }
  // an edge that runs through a third corner is the two edges it covers: keep the short ones
  const keep = edges.filter(
    (e) =>
      !out.some((c) => {
        if (c.n === e.from || c.n === e.to) return false;
        const L = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
        const t =
          ((c.at[0] - e.a[0]) * (e.b[0] - e.a[0]) +
            (c.at[1] - e.a[1]) * (e.b[1] - e.a[1])) /
          (L * L);
        if (t < 0.05 || t > 0.95) return false;
        const d =
          Math.abs(
            (c.at[0] - e.a[0]) * (e.b[1] - e.a[1]) -
              (c.at[1] - e.a[1]) * (e.b[0] - e.a[0]),
          ) / L;
        return d < 1.5;
      }),
  );
  keep.forEach((e, i) => (e.n = i + 1));
  return { corners: out, edges: keep };
}

/**
 * The line on which a mark's twin lies: through the mark toward the vanishing point of the
 * subject's x axis (the twins of a symmetric subject are joined by lines parallel to x). The
 * vanishing point, or null when x is parallel to the picture (the line then runs along `dir`).
 */
export function twinLine(B: Basis, mark: Px): { vp: Px | null; dir: Px } {
  const dr = B.r[0];
  const du = B.u[0];
  const df = B.f[0];
  if (Math.abs(df) < 1e-9) {
    const l = Math.hypot(dr, du) || 1;
    return { vp: null, dir: [dr / l, -du / l] };
  }
  const vp: Px = [B.cx + (B.F * dr) / df, B.cy - (B.F * du) / df];
  const dx = vp[0] - mark[0];
  const dy = vp[1] - mark[1];
  const l = Math.hypot(dx, dy) || 1;
  return { vp, dir: [dx / l, dy / l] };
}

/** Candidates within `within` px of the twin line of a mark, nearest the line first. */
export function twinCandidates(
  B: Basis,
  mark: Px,
  corners: CornerCand[],
  within = 3,
): {
  vp: Px | null;
  dir: Px;
  near: { n: number; at: Px; off_px: number; along_px: number }[];
} {
  const { vp, dir } = twinLine(B, mark);
  const near = corners
    .map((c) => {
      const dx = c.at[0] - mark[0];
      const dy = c.at[1] - mark[1];
      return {
        n: c.n,
        at: c.at,
        off_px: Math.round(Math.abs(dx * dir[1] - dy * dir[0]) * 10) / 10,
        along_px: Math.round((dx * dir[0] + dy * dir[1]) * 10) / 10,
      };
    })
    .filter((c) => c.off_px <= within && Math.abs(c.along_px) > 2)
    .sort((a, b) => a.off_px - b.off_px);
  return { vp, dir, near };
}

/**
 * Candidates on faceted art whose facets differ little in shade: edges are the straight borders
 * found by region growing (lines.ts), longest first, so short marks rank last and `min_length`
 * leaves them out; corners are where those borders meet, the structure-tensor corners not near a
 * junction, and the borders' free ends. Every edge's ends are numbered corners.
 */
function facetCandidates(
  r: Raster,
  rect: [number, number, number, number] | undefined,
  opts: { max?: number; sensitivity?: number; min_length?: number },
): { corners: CornerCand[]; edges: EdgeCand[] } {
  const lines = straightLines(r, rect, {
    sensitivity: opts.sensitivity,
    min_length: opts.min_length,
  });
  const base = suggest(r, rect, { max: opts.max });
  const pts: { at: Px; strength: number }[] = [];
  const near = (p: Px, d: number) =>
    pts.find((q) => Math.hypot(q.at[0] - p[0], q.at[1] - p[1]) < d);
  for (const j of junctions(lines))
    if (!near(j, 2.5)) pts.push({ at: j, strength: 100 });
  for (const c of base.corners)
    if (!near(c.at, 2.5)) pts.push({ at: c.at, strength: c.strength });
  for (const l of lines)
    for (const e of [l.a, l.b])
      if (!near(e, 4)) pts.push({ at: e, strength: 0 });
  pts.sort(
    (a, b) =>
      Math.floor(a.at[1] / 20) - Math.floor(b.at[1] / 20) || a.at[0] - b.at[0],
  );
  const corners: CornerCand[] = pts.map((p, i) => ({
    n: i + 1,
    at: [Math.round(p.at[0] * 100) / 100, Math.round(p.at[1] * 100) / 100],
    strength: p.strength,
  }));
  const nearest = (p: Px) => {
    let best = corners[0];
    let bd = Infinity;
    for (const c of corners) {
      const d = Math.hypot(c.at[0] - p[0], c.at[1] - p[1]);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  };
  const edges: EdgeCand[] = lines.map((l, i) => {
    const a = nearest(l.a);
    const b = nearest(l.b);
    return {
      n: i + 1,
      a: l.a,
      b: l.b,
      from: a.n,
      to: b.n,
      contrast: Math.round(l.contrast),
    };
  });
  return { corners, edges };
}
