// Atlas packing, our own: a raster packer that places each chart by its true shape (so small
// charts fill the holes and the empty corners of large ones), with the skyline packer for boxes.
// Both are deterministic. Shapes are footprints on a grid of `cell` texels, grown by half the
// margin all round, so two charts whose footprints do not meet are at least `margin` apart.

export interface Box {
  w: number;
  h: number;
  /** Never turned. */
  fixed?: boolean;
}

export interface Placed {
  x: number;
  y: number;
  /** Turned a quarter (width and height swapped). */
  rot: boolean;
}

/**
 * Skyline packing, longest side first: each box goes where it leaves the least empty space under
 * it among the places where its top edge ends lowest, lying or turned a quarter. Returns top-left
 * corners, or null when it does not fit in side x height.
 */
export function packSkyline(
  boxes: Box[],
  side: number,
  height = side,
): Placed[] | null {
  const order = boxes
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Math.max(boxes[b].w, boxes[b].h) - Math.max(boxes[a].w, boxes[a].h) ||
        Math.min(boxes[b].w, boxes[b].h) - Math.min(boxes[a].w, boxes[a].h) ||
        a - b,
    );
  let sx = [0],
    sy = [0],
    sw = [side];
  const out = new Array<Placed>(boxes.length);
  for (const i of order) {
    const b = boxes[i];
    let best = Infinity,
      bx = 0,
      by = 0,
      found = false,
      brot = false,
      bwaste = Infinity;
    for (const rot of [false, true]) {
      const w = rot ? b.h : b.w,
        h = rot ? b.w : b.h;
      if (w > side || h > height) continue;
      if (rot && (b.w === b.h || b.fixed)) continue;
      for (let s = 0; s < sx.length; s++) {
        const x = sx[s];
        if (x + w > side) break;
        let y = 0,
          j = s,
          left = w;
        while (left > 0) {
          if (sy[j] > y) y = sy[j];
          left -= sw[j];
          j++;
        }
        if (y + h > height) continue;
        const top = y + h;
        if (top > best) continue;
        let waste = 0;
        left = w;
        for (let k = s; left > 0; k++) {
          const u = Math.min(left, sw[k]);
          waste += (y - sy[k]) * u;
          left -= u;
        }
        if (top < best || waste < bwaste || (waste === bwaste && x < bx)) {
          best = top;
          bwaste = waste;
          bx = x;
          by = y;
          found = true;
          brot = rot;
        }
      }
    }
    if (!found) return null;
    out[i] = { x: bx, y: by, rot: brot };
    const w = brot ? b.h : b.w;
    const top = by + (brot ? b.w : b.h);
    const nx: number[] = [],
      ny: number[] = [],
      nw: number[] = [];
    const push = (x: number, y: number, ww: number) => {
      if (ww <= 0) return;
      const n = nx.length;
      if (n && ny[n - 1] === y && nx[n - 1] + nw[n - 1] === x) nw[n - 1] += ww;
      else {
        nx.push(x);
        ny.push(y);
        nw.push(ww);
      }
    };
    const bx1 = bx + w;
    for (let s = 0; s < sx.length; s++)
      if (sx[s] < bx) push(sx[s], sy[s], Math.min(sw[s], bx - sx[s]));
    push(bx, top, w);
    for (let s = 0; s < sx.length; s++) {
      const e = sx[s] + sw[s];
      if (e > bx1) {
        const a = Math.max(sx[s], bx1);
        push(a, sy[s], e - a);
      }
    }
    sx = nx;
    sy = ny;
    sw = nw;
  }
  return out;
}

/** A shape to place: its content size in texels and its triangles in content texels (x, y per corner). */
export interface Shape {
  w: number;
  h: number;
  /** 6 numbers per triangle; empty for a plain box. */
  tris: ArrayLike<number>;
  fixed?: boolean;
}

/** Footprint cells as runs per row: rows[r] = [a0, b0, a1, b1, ...] (b exclusive). */
interface Footprint {
  wc: number;
  hc: number;
  rows: number[][];
  /** Longest run per row. */
  longest: number[];
  cells: number;
}

/** The footprint of a shape (turned or not) on cells of `cell` texels, grown by `grow` texels. */
function footprint(
  s: Shape,
  rot: boolean,
  cell: number,
  grow: number,
): Footprint {
  const W = (rot ? s.h : s.w) + 2 * grow,
    H = (rot ? s.w : s.h) + 2 * grow;
  const wc = Math.max(1, Math.ceil(W / cell)),
    hc = Math.max(1, Math.ceil(H / cell));
  const grid = new Uint8Array(wc * hc);
  const T = s.tris.length / 6;
  if (!T) grid.fill(1);
  else {
    const p = new Float64Array(6);
    for (let t = 0; t < T; t++) {
      for (let k = 0; k < 3; k++) {
        const x = s.tris[t * 6 + k * 2],
          y = s.tris[t * 6 + k * 2 + 1];
        // a quarter turn keeps the reading: (x, y) -> (h - y, x)
        p[k * 2] = (rot ? s.h - y : x) + grow;
        p[k * 2 + 1] = (rot ? x : y) + grow;
      }
      // row by row: the triangle's x range inside the row's band (grown by `grow`), conservative
      const ymin = Math.min(p[1], p[3], p[5]) - grow,
        ymax = Math.max(p[1], p[3], p[5]) + grow;
      const j0 = Math.max(0, Math.floor(ymin / cell)),
        j1 = Math.min(hc - 1, Math.floor(ymax / cell));
      for (let j = j0; j <= j1; j++) {
        const b0 = j * cell - grow,
          b1 = (j + 1) * cell + grow;
        let lo = Infinity,
          hi = -Infinity;
        for (let k = 0; k < 3; k++) {
          const ax = p[k * 2],
            ay = p[k * 2 + 1];
          if (ay >= b0 && ay <= b1) {
            lo = Math.min(lo, ax);
            hi = Math.max(hi, ax);
          }
          const bx = p[((k + 1) % 3) * 2],
            by = p[((k + 1) % 3) * 2 + 1];
          for (const yb of [b0, b1])
            if ((ay - yb) * (by - yb) < 0) {
              const x = ax + ((bx - ax) * (yb - ay)) / (by - ay);
              lo = Math.min(lo, x);
              hi = Math.max(hi, x);
            }
        }
        if (!(lo <= hi)) continue;
        const i0 = Math.max(0, Math.floor((lo - grow) / cell)),
          i1 = Math.min(wc - 1, Math.floor((hi + grow) / cell));
        grid.fill(1, j * wc + i0, j * wc + i1 + 1);
      }
    }
  }
  const rows: number[][] = [];
  const longest: number[] = [];
  let cells = 0;
  for (let j = 0; j < hc; j++) {
    const r: number[] = [];
    let best = 0;
    for (let i = 0; i < wc; i++) {
      if (!grid[j * wc + i]) continue;
      let e = i;
      while (e < wc && grid[j * wc + e]) e++;
      r.push(i, e);
      best = Math.max(best, e - i);
      cells += e - i;
      i = e;
    }
    rows.push(r);
    longest.push(best);
  }
  return { wc, hc, rows, longest, cells };
}

/**
 * Raster packing: largest footprint first, each at the first place (top row first, then left)
 * where its cells meet no placed cell, lying or turned a quarter, whichever is higher up.
 * Returns the content's top-left corner per shape in texels, or null when one does not fit.
 */
export function packRaster(
  shapes: Shape[],
  side: number,
  margin: number,
  cell = Math.max(1, Math.floor(side / 2048)),
): Placed[] | null {
  const G = Math.floor(side / cell);
  const grow = margin / 2;
  const free = new Int32Array(G * G);
  const rowMax = new Int32Array(G).fill(G);
  for (let y = 0; y < G; y++)
    for (let x = 0; x < G; x++) free[y * G + x] = G - x;
  const fps = shapes.map((s) => footprint(s, false, cell, grow));
  const order = shapes
    .map((_, i) => i)
    .sort(
      (a, b) =>
        fps[b].cells - fps[a].cells ||
        Math.max(fps[b].wc, fps[b].hc) - Math.max(fps[a].wc, fps[a].hc) ||
        a - b,
    );
  const out = new Array<Placed>(shapes.length);
  const find = (f: Footprint): [number, number] | null => {
    for (let y = 0; y + f.hc <= G; y++) {
      let ok = true;
      for (let r = 0; r < f.hc; r++)
        if (rowMax[y + r] < f.longest[r]) {
          ok = false;
          break;
        }
      if (!ok) continue;
      let x = 0;
      while (x + f.wc <= G) {
        let jump = 0;
        for (let r = 0; r < f.hc && !jump; r++) {
          const row = f.rows[r];
          const base = (y + r) * G + x;
          for (let q = 0; q < row.length; q += 2) {
            const need = row[q + 1] - row[q];
            const have = free[base + row[q]];
            if (have < need) {
              // past the occupied run (stored as minus its length) or the free run that is too short
              jump = have <= 0 ? -have : have + 1;
              break;
            }
          }
        }
        if (!jump) return [x, y];
        x += jump;
      }
    }
    return null;
  };
  for (const i of order) {
    let f = fps[i];
    let at = find(f);
    let rot = false;
    if (!shapes[i].fixed && shapes[i].w !== shapes[i].h) {
      const g = footprint(shapes[i], true, cell, grow);
      const at2 = find(g);
      if (
        at2 &&
        (!at || at2[1] < at[1] || (at2[1] === at[1] && at2[0] < at[0]))
      ) {
        at = at2;
        f = g;
        rot = true;
      }
    }
    if (!at) return null;
    const [x, y] = at;
    for (let r = 0; r < f.hc; r++) {
      const row = f.rows[r];
      if (!row.length) continue;
      const yy = y + r;
      for (let q = 0; q < row.length; q += 2)
        for (let c = row[q]; c < row[q + 1]; c++) free[yy * G + x + c] = 0;
      // runs of this row again, right to left: free runs as their length, occupied as minus it
      let run = 0,
        occ = 0,
        best = 0;
      for (let c = G - 1; c >= 0; c--) {
        const i = yy * G + c;
        if (free[i] > 0) {
          run++;
          occ = 0;
          free[i] = run;
          if (run > best) best = run;
        } else {
          occ++;
          run = 0;
          free[i] = -occ;
        }
      }
      rowMax[yy] = best;
    }
    out[i] = { x: x * cell + grow, y: y * cell + grow, rot };
  }
  return out;
}
