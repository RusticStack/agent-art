// Projection and raster tools of the compare service: a view's picture axes, model triangles
// and traced outlines drawn into one grid of picture pixels, distance fields and the pieces
// where two masks differ.
// Axes: right-handed, Y up, metres. The asset faces +Z; its left side is +X.
// A view names where the camera stands: azimuth from +Z towards +X, elevation up from the ground.

export type V3 = [number, number, number];
export type P2 = [number, number];

const VIEW_ANGLES: Record<string, [number, number]> = {
  front: [0, 0],
  back: [180, 0],
  left: [90, 0],
  right: [-90, 0],
  top: [0, 90],
  bottom: [0, -90],
};

/** Angles of a reference view name ("left", "30:15"); null for "perspective". */
export function viewAngles(view: string): [number, number] | null {
  if (VIEW_ANGLES[view]) return VIEW_ANGLES[view];
  const m = /^(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)$/.exec(view);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Picture axes of an orthographic view: right and up in world terms. */
export function viewBasis(az: number, el: number): { right: V3; up: V3 } {
  const a = (az * Math.PI) / 180;
  const e = (el * Math.PI) / 180;
  const toCam: V3 = [
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  ];
  const right: V3 = [Math.cos(a), 0, -Math.sin(a)];
  return { right, up: norm(cross(toCam, right)) };
}

/** Maps a world point (metres) to picture pixels. */
export type Projector = {
  kind: "ortho" | "perspective";
  px(p: V3): P2;
  /** Picture axes in world terms (orthographic only; mirrored pictures flip `right`). */
  right?: V3;
  up?: V3;
  /** Metres per picture pixel (orthographic only). */
  mpp?: number;
};

/** Orthographic: `origin` is the picture pixel where the world origin lies. */
export function orthoProjector(
  az: number,
  el: number,
  mpp: number,
  origin: P2,
  mirrored: boolean,
): Projector {
  const b = viewBasis(az, el);
  const right: V3 = mirrored
    ? [-b.right[0], -b.right[1], -b.right[2]]
    : b.right;
  return {
    kind: "ortho",
    right,
    up: b.up,
    mpp,
    px: (p) => [
      origin[0] + dot(p, right) / mpp,
      origin[1] - dot(p, b.up) / mpp,
    ],
  };
}

/** A perspective camera in the look service's form (fov vertical, degrees). */
export type CameraIn = {
  fov?: number;
  position?: V3;
  target?: V3;
  az?: number;
  el?: number;
  distance?: number;
};

/** Perspective: the fov spans `heightPx`; the optical centre is `centre` (picture pixels). */
export function perspectiveProjector(
  cam: CameraIn,
  defaultTarget: V3,
  heightPx: number,
  centre: P2,
  mirrored: boolean,
): Projector {
  const target = cam.target ?? defaultTarget;
  let pos = cam.position;
  if (!pos) {
    const d = Number(cam.distance);
    if (!(d > 0))
      throw new Error(
        "compare: a camera needs a position, or az, el and distance, e.g. {fov:35, az:30, el:15, distance:2}",
      );
    const a = ((cam.az ?? 0) * Math.PI) / 180;
    const e = ((cam.el ?? 0) * Math.PI) / 180;
    pos = [
      target[0] + d * Math.sin(a) * Math.cos(e),
      target[1] + d * Math.sin(e),
      target[2] + d * Math.cos(a) * Math.cos(e),
    ];
  }
  const fwd = norm(sub(target, pos));
  let right = cross(fwd, [0, 1, 0]);
  if (Math.hypot(...right) < 1e-9) right = [1, 0, 0];
  right = norm(right);
  const up = cross(right, fwd);
  const f = heightPx / 2 / Math.tan((((cam.fov ?? 40) * Math.PI) / 180) * 0.5);
  const s = mirrored ? -1 : 1;
  const P = pos;
  return {
    kind: "perspective",
    px: (p) => {
      const q = sub(p, P);
      const z = Math.max(1e-9, dot(q, fwd));
      return [
        centre[0] + (s * f * dot(q, right)) / z,
        centre[1] - (f * dot(q, up)) / z,
      ];
    },
  };
}

/** A grid of picture pixels, `k` cells per pixel, its corner at picture pixel (x0, y0). */
export type Grid = { x0: number; y0: number; k: number; w: number; h: number };

/** A grid over a picture-pixel box with a margin, at most about `maxSide` cells along its long side. */
export function gridOver(
  box: [number, number, number, number],
  marginPx: number,
  maxSide = 900,
): Grid {
  const x0 = Math.floor(box[0] - marginPx);
  const y0 = Math.floor(box[1] - marginPx);
  const x1 = Math.ceil(box[2] + marginPx);
  const y1 = Math.ceil(box[3] + marginPx);
  const long = Math.max(1, x1 - x0, y1 - y0);
  const k = Math.max(0.05, Math.min(4, maxSide / long));
  return {
    x0,
    y0,
    k,
    w: Math.max(1, Math.ceil((x1 - x0) * k)),
    h: Math.max(1, Math.ceil((y1 - y0) * k)),
  };
}

/** Fill projected triangles (picture pixels) into a mask; cells are sampled at their centres. */
export function fillTriangles(g: Grid, tris: P2[][]): Uint8Array {
  const m = new Uint8Array(g.w * g.h);
  for (const t of tris) {
    const q = t.map((p) => [(p[0] - g.x0) * g.k, (p[1] - g.y0) * g.k]);
    const [a, b, c] = q;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    const sx0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const sx1 = Math.min(g.w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const sy0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const sy1 = Math.min(g.h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const sg = area > 0 ? 1 : -1;
    for (let y = sy0; y <= sy1; y++) {
      const py = y + 0.5;
      for (let x = sx0; x <= sx1; x++) {
        const px = x + 0.5;
        const w0 =
          sg * ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]));
        const w1 =
          sg * ((c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]));
        const w2 =
          sg * ((a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]));
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) m[y * g.w + x] = 1;
      }
    }
  }
  return m;
}

/** Fill a closed polygon (picture pixels), even-odd rule, cells sampled at their centres. */
export function fillPolygon(g: Grid, poly: P2[]): Uint8Array {
  const m = new Uint8Array(g.w * g.h);
  const q = poly.map((p) => [(p[0] - g.x0) * g.k, (p[1] - g.y0) * g.k]);
  const n = q.length;
  const xs: number[] = [];
  for (let y = 0; y < g.h; y++) {
    const py = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < n; i++) {
      const a = q[i];
      const b = q[(i + 1) % n];
      if (a[1] <= py !== b[1] <= py)
        xs.push(a[0] + ((py - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((u, v) => u - v);
    for (let j = 0; j + 1 < xs.length; j += 2) {
      const s = Math.max(0, Math.ceil(xs[j] - 0.5));
      const e = Math.min(g.w - 1, Math.floor(xs[j + 1] - 0.5));
      for (let x = s; x <= e; x++) m[y * g.w + x] = 1;
    }
  }
  return m;
}

/** Points along stored outline segments ([x0,y0,x1,y1] lines, [.., xm, ym] arcs through a point), every `step` px. */
export function sampleSegments(segs: number[][], step = 0.5): P2[] {
  const out: P2[] = [];
  for (const s of segs) {
    if (s.length < 6) {
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]) / step),
      );
      for (let i = 0; i < n; i++)
        out.push([
          s[0] + ((s[2] - s[0]) * i) / n,
          s[1] + ((s[3] - s[1]) * i) / n,
        ]);
      continue;
    }
    const arc = arcOf(s);
    if (!arc) {
      out.push([s[0], s[1]], [s[4], s[5]]);
      continue;
    }
    const n = Math.max(2, Math.ceil((Math.abs(arc.sweep) * arc.r) / step));
    for (let i = 0; i < n; i++) {
      const a = arc.a0 + (arc.sweep * i) / n;
      out.push([arc.cx + arc.r * Math.cos(a), arc.cy + arc.r * Math.sin(a)]);
    }
  }
  return out;
}

function arcOf(
  v: number[],
): { cx: number; cy: number; r: number; a0: number; sweep: number } | null {
  const [x0, y0, x1, y1, xm, ym] = v;
  const d = 2 * (x0 * (ym - y1) + xm * (y1 - y0) + x1 * (y0 - ym));
  if (Math.abs(d) < 1e-9) return null;
  const s0 = x0 * x0 + y0 * y0;
  const sm = xm * xm + ym * ym;
  const s1 = x1 * x1 + y1 * y1;
  const cx = (s0 * (ym - y1) + sm * (y1 - y0) + s1 * (y0 - ym)) / d;
  const cy = (s0 * (x1 - xm) + sm * (x0 - x1) + s1 * (xm - x0)) / d;
  const tw = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const a1 = Math.atan2(y1 - cy, x1 - cx);
  const am = Math.atan2(ym - cy, xm - cx);
  const ccw = tw(a1 - a0);
  const sweep = tw(am - a0) <= ccw ? ccw : ccw - 2 * Math.PI;
  return { cx, cy, r: Math.hypot(x0 - cx, y0 - cy), a0, sweep };
}

/** Exact Euclidean distance (in cells) from every cell to the nearest set cell of `m`. */
export function distanceTo(m: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e20;
  const f = new Float64Array(Math.max(w, h));
  const d = new Float64Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h));
  const z = new Float64Array(Math.max(w, h) + 1);
  const g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = m[i] ? 0 : INF;
  const pass = (n: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) g[y * w + x] = d[x];
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(g[i]);
  return out;
}

/** A connected piece of cells in A but not in B, with its largest distance to B. */
export type Piece = {
  cells: number;
  /** Largest distance from the piece to B, in picture pixels. */
  gapPx: number;
  /** Bounds in picture pixels: x0, y0, x1, y1. */
  box: [number, number, number, number];
  /** Picture pixel of the largest gap. */
  at: P2;
  /** B was empty: the gap is capped at the grid's diagonal, not measured. */
  noOverlap?: boolean;
};

/** Pieces of A outside B (8-connected), largest gap first; pieces under `minGapPx` are dropped. */
export function piecesOutside(
  g: Grid,
  a: Uint8Array,
  b: Uint8Array,
  minGapPx: number,
): Piece[] {
  // with nothing in B there is no distance to measure: every piece is capped at the grid's
  // diagonal and marked (no overlap), never an endless number
  let anyB = false;
  for (let i = 0; i < b.length && !anyB; i++) if (b[i]) anyB = true;
  const cap = Math.hypot(g.w, g.h);
  const dist = anyB
    ? distanceTo(b, g.w, g.h)
    : new Float32Array(g.w * g.h).fill(cap);
  const seen = new Uint8Array(g.w * g.h);
  const out: Piece[] = [];
  const stack: number[] = [];
  for (let i = 0; i < g.w * g.h; i++) {
    if (!a[i] || b[i] || seen[i]) continue;
    stack.length = 0;
    stack.push(i);
    seen[i] = 1;
    let cells = 0;
    let best = -1;
    let bestAt = i;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    while (stack.length) {
      const c = stack.pop() as number;
      cells++;
      const x = c % g.w;
      const y = (c - x) / g.w;
      if (dist[c] > best) {
        best = dist[c];
        bestAt = c;
      }
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h) continue;
          const n = ny * g.w + nx;
          if (a[n] && !b[n] && !seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        }
    }
    const gapPx = Math.min(best, cap) / g.k;
    if (gapPx < minGapPx) continue;
    const bx = bestAt % g.w;
    out.push({
      cells,
      gapPx,
      noOverlap: !anyB,
      box: [
        g.x0 + x0 / g.k,
        g.y0 + y0 / g.k,
        g.x0 + (x1 + 1) / g.k,
        g.y0 + (y1 + 1) / g.k,
      ],
      at: [g.x0 + (bx + 0.5) / g.k, g.y0 + ((bestAt - bx) / g.w + 0.5) / g.k],
    });
  }
  return out.sort((p, q) => q.gapPx - p.gapPx);
}

/** Share of A and B that overlaps: |A and B| / |A or B|. */
export function overlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let any = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) both++;
    if (a[i] || b[i]) any++;
  }
  return any ? both / any : 1;
}
