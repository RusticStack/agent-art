// Camera of a perspective picture, fitted to the silhouette: the camera whose render of the model's
// silhouette lies on the picture's mask. No point pairs are read. Coarse search over directions at a
// low size (distance, shift and roll follow from the mask's size, centre and long axis), then
// refinement of all seven numbers (direction, roll, distance, field of view, picture shift) against
// the border distance at growing sizes. The reply names the second-best direction and the places of
// the worst gaps, so a wrong model is not mistaken for a wrong camera.
//
// Camera convention as the look service: Y up, the camera looks at `target` from `position`, vertical
// field of view `fov` over the picture height. Roll turns the picture about the view axis; shift moves
// the picture's centre (pixels, + right and down). With roll or shift the look service needs `matrix`
// (camera to world) and `projection`; both are given.

export type V3 = [number, number, number];

export type FitMesh = {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
};

/** The numbers searched. Angles in degrees. */
export type CamParams = {
  az: number;
  el: number;
  roll: number;
  /** Distance from the target (the model's bounding-box centre), metres. */
  distance: number;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Shift of the picture centre in picture pixels (+ right, + down). */
  sx: number;
  sy: number;
};

export type Target = {
  width: number;
  height: number;
  /** Coverage 0..255 per pixel. */
  a: Uint8Array;
  /**
   * Where to compare (255 inside), for a model that covers only part of the subject: mask and
   * render are both cut to it, so its border is no gap.
   */
  window?: Uint8Array;
};

type Level = {
  scale: number;
  w: number;
  h: number;
  mask: Uint8Array;
  /** Distance (px at this level) to the mask's border, per pixel. */
  dist: Float32Array;
  border: Int32Array;
  area: number;
  cx: number;
  cy: number;
  axis: number;
  win: Uint8Array | null;
};

const D2R = Math.PI / 180;

// ---------------------------------------------------------------- projection

type Basis = { P: V3; r: V3; u: V3; f: V3; F: number; cx: number; cy: number };

function basisOf(c: CamParams, centre: V3, W: number, H: number): Basis {
  const az = c.az * D2R;
  const el = c.el * D2R;
  const dir: V3 = [
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  ];
  const P: V3 = [
    centre[0] + dir[0] * c.distance,
    centre[1] + dir[1] * c.distance,
    centre[2] + dir[2] * c.distance,
  ];
  const f: V3 = [-dir[0], -dir[1], -dir[2]];
  let up: V3 = [0, 1, 0];
  if (Math.abs(f[1]) > 0.999) up = [0, 0, -1];
  let r = cross(f, up);
  r = norm(r);
  let u = cross(r, f);
  const k = c.roll * D2R;
  const cs = Math.cos(k);
  const sn = Math.sin(k);
  const r2: V3 = [
    r[0] * cs + u[0] * sn,
    r[1] * cs + u[1] * sn,
    r[2] * cs + u[2] * sn,
  ];
  u = [u[0] * cs - r[0] * sn, u[1] * cs - r[1] * sn, u[2] * cs - r[2] * sn];
  r = r2;
  const F = H / 2 / Math.tan((c.fov * D2R) / 2);
  return { P, r, u, f, F, cx: W / 2 + c.sx, cy: H / 2 + c.sy };
}

function cross(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Picture position (px) of a point, or null behind the camera. */
export function projectPoint(
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
  p: V3,
): [number, number] | null {
  const B = basisOf(c, centre, W, H);
  const v: V3 = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
  const z = v[0] * B.f[0] + v[1] * B.f[1] + v[2] * B.f[2];
  if (z <= 1e-9) return null;
  const x = v[0] * B.r[0] + v[1] * B.r[1] + v[2] * B.r[2];
  const y = v[0] * B.u[0] + v[1] * B.u[1] + v[2] * B.u[2];
  return [B.cx + (B.F * x) / z, B.cy - (B.F * y) / z];
}

/**
 * Silhouette of the mesh for a camera, rendered at `scale` of the picture's size (w x h pixels):
 * 1 where any triangle covers the pixel centre. Triangles reaching behind the camera are skipped.
 */
export function silhouette(
  mesh: FitMesh,
  centre: V3,
  c: CamParams,
  W: number,
  H: number,
  scale: number,
  w: number,
  h: number,
  out?: Uint8Array,
): Uint8Array {
  const B = basisOf(c, centre, W, H);
  const pos = mesh.positions;
  const nv = pos.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const Z = new Float64Array(nv);
  for (let i = 0; i < nv; i++) {
    const vx = pos[3 * i] - B.P[0];
    const vy = pos[3 * i + 1] - B.P[1];
    const vz = pos[3 * i + 2] - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    Z[i] = z;
    const x = vx * B.r[0] + vy * B.r[1] + vz * B.r[2];
    const y = vx * B.u[0] + vy * B.u[1] + vz * B.u[2];
    X[i] = (B.cx + (B.F * x) / z) * scale - 0.5;
    Y[i] = (B.cy - (B.F * y) / z) * scale - 0.5;
  }
  const m = out ?? new Uint8Array(w * h);
  m.fill(0);
  const idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const d = idx[t + 2];
    if (Z[a] <= 1e-6 || Z[b] <= 1e-6 || Z[d] <= 1e-6) continue;
    fillTri(m, w, h, X[a], Y[a], X[b], Y[b], X[d], Y[d]);
  }
  return m;
}

function fillTri(
  m: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (area === 0) return;
  const s = area > 0 ? 1 : -1;
  const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2)));
  const maxX = Math.min(w - 1, Math.floor(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2)));
  const maxY = Math.min(h - 1, Math.floor(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return;
  for (let y = minY; y <= maxY; y++) {
    // the span of this row inside the triangle, from the three edges
    let lo = minX;
    let hi = maxX;
    const edges: [number, number, number, number][] = [
      [x0, y0, x1, y1],
      [x1, y1, x2, y2],
      [x2, y2, x0, y0],
    ];
    let empty = false;
    for (const [ax, ay, bx, by] of edges) {
      // inside: s * ((bx-ax)*(y-ay) - (by-ay)*(x-ax)) >= 0, linear in x
      const k = -s * (by - ay);
      const c = s * (bx - ax) * (y - ay) + s * (by - ay) * ax;
      if (k === 0) {
        if (c < 0) {
          empty = true;
          break;
        }
      } else if (k > 0) lo = Math.max(lo, Math.ceil(-c / k));
      else hi = Math.min(hi, Math.floor(-c / k));
    }
    if (empty || lo > hi) continue;
    m.fill(1, y * w + lo, y * w + hi + 1);
  }
}

// ---------------------------------------------------------------- picture side

/** Exact squared Euclidean distance transform to the set pixels (Felzenszwalb and Huttenlocher). */
export function edt(feature: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e20;
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = feature[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const o = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (len: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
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
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      o[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) d[y * w + x] = o[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) d[y * w + x] = o[x];
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(d[i]);
  return out;
}

/** Border pixels of a 0/1 mask: set pixels with an unset 4-neighbour (or on the frame). */
function borderOf(m: Uint8Array, w: number, h: number): Uint8Array {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!m[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !m[i - 1] ||
        !m[i + 1] ||
        !m[i - w] ||
        !m[i + w]
      )
        o[i] = 1;
    }
  return o;
}

function moments(
  m: Uint8Array,
  w: number,
  h: number,
): { area: number; cx: number; cy: number; axis: number } {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) {
        n++;
        sx += x;
        sy += y;
      }
  if (!n) return { area: 0, cx: w / 2, cy: h / 2, axis: 0 };
  const cx = sx / n;
  const cy = sy / n;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) {
        xx += (x - cx) * (x - cx);
        yy += (y - cy) * (y - cy);
        xy += (x - cx) * (y - cy);
      }
  return { area: n, cx, cy, axis: 0.5 * Math.atan2(2 * xy, xx - yy) };
}

function level(t: Target, scale: number): Level {
  const w = Math.max(8, Math.round(t.width * scale));
  const h = Math.max(8, Math.round(t.height * scale));
  const sx = t.width / w;
  const sy = t.height / h;
  const mask = new Uint8Array(w * h);
  const win = t.window ? new Uint8Array(w * h) : null;
  // area average of the coverage, then half
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const X0 = Math.floor(x * sx);
      const X1 = Math.max(X0 + 1, Math.floor((x + 1) * sx));
      const Y0 = Math.floor(y * sy);
      const Y1 = Math.max(Y0 + 1, Math.floor((y + 1) * sy));
      let s = 0;
      let sw = 0;
      let n = 0;
      for (let Y = Y0; Y < Math.min(Y1, t.height); Y++)
        for (let X = X0; X < Math.min(X1, t.width); X++) {
          s += t.a[Y * t.width + X];
          if (t.window) sw += t.window[Y * t.width + X];
          n++;
        }
      const inWin = !win || (n > 0 && sw / n > 127.5);
      if (win) win[y * w + x] = inWin ? 1 : 0;
      mask[y * w + x] = inWin && n && s / n > 127.5 ? 1 : 0;
    }
  const b = borderOf(mask, w, h);
  const dist = edt(b, w, h);
  const border: number[] = [];
  for (let i = 0; i < w * h; i++) if (b[i]) border.push(i);
  const mo = moments(mask, w, h);
  return {
    scale: w / t.width,
    w,
    h,
    mask,
    dist,
    border: Int32Array.from(border),
    area: mo.area,
    cx: mo.cx,
    cy: mo.cy,
    axis: mo.axis,
    win,
  };
}

// ---------------------------------------------------------------- scores

type Score = {
  iou: number;
  /** Symmetric mean border distance, px at this level. */
  mean: number;
  cost: number;
};

/**
 * Overlap and border distance. `both`: the mean of both ways (model border to the mask's border and
 * back, one distance transform more); else the model's border only, with the overlap standing in
 * for the other way (fast, used while searching).
 */
function score(L: Level, r: Uint8Array, both = true): Score {
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = L.mask[i];
    if (a && b) inter++;
    if (a || b) uni++;
  }
  const iou = uni ? inter / uni : 0;
  if (!inter) return { iou, mean: 1e6, cost: 1e6 };
  const rb = borderOf(r, L.w, L.h);
  let s1 = 0;
  let n1 = 0;
  for (let i = 0; i < rb.length; i++)
    if (rb[i]) {
      s1 += L.dist[i];
      n1++;
    }
  if (!both) {
    const m1 = s1 / (n1 || 1);
    return {
      iou,
      mean: m1,
      cost: m1 + 0.25 * Math.sqrt(L.w * L.h) * (1 - iou),
    };
  }
  const rd = edt(rb, L.w, L.h);
  let s2 = 0;
  for (const i of L.border) s2 += rd[i];
  const n2 = L.border.length || 1;
  const mean = 0.5 * (s1 / (n1 || 1) + s2 / n2);
  // the border distance leads; overlap keeps a far-off start from settling on a sliver
  return { iou, mean, cost: mean + 0.25 * Math.sqrt(L.w * L.h) * (1 - iou) };
}

// ---------------------------------------------------------------- search

export type FitOptions = {
  /** Field of view bounds, degrees (vertical). Default [8, 100]. */
  fov?: [number, number];
  /** A rough start: a look view name ("front_left_low") or {az, el}. Not required. */
  from?: { az: number; el: number } | null;
  /** Coarse direction step, degrees (default 15). */
  step?: number;
  /** Largest picture side at the last refinement (default 1024). */
  finest?: number;
};

export type Gap = {
  at: [number, number];
  px: number;
  /** "model outside the mask" or "mask outside the model". */
  kind: string;
};

export type CamFit = {
  params: CamParams;
  iou: number;
  meanPx: number;
  worstPx: number;
  gaps: Gap[];
  second: {
    params: CamParams;
    iou: number;
    meanPx: number;
    apartDeg: number;
  } | null;
  ms: number;
  evals: number;
};

export function meshCentre(mesh: FitMesh): { centre: V3; size: number } {
  const p = mesh.positions;
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[i + k]);
      hi[k] = Math.max(hi[k], p[i + k]);
    }
  return {
    centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
    size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]),
  };
}

function wrapDeg(a: number): number {
  return ((((a + 180) % 360) + 360) % 360) - 180;
}

/** Angle between two view directions, degrees. */
export function apart(a: CamParams, b: CamParams): number {
  const d = (c: CamParams): V3 => [
    Math.sin(c.az * D2R) * Math.cos(c.el * D2R),
    Math.sin(c.el * D2R),
    Math.cos(c.az * D2R) * Math.cos(c.el * D2R),
  ];
  const p = d(a);
  const q = d(b);
  const c = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  return Math.acos(c) / D2R;
}

/** Fit the camera of a picture to the mesh's silhouette. */
export function fitCameraToMask(
  mesh: FitMesh,
  target: Target,
  opt: FitOptions = {},
): CamFit {
  const t0 = performance.now();
  const { centre, size } = meshCentre(mesh);
  const W = target.width;
  const H = target.height;
  const [fmin, fmax] = opt.fov ?? [8, 100];
  const step = opt.step ?? 15;
  let evals = 0;
  const longest = Math.max(W, H);
  const coarse = level(target, Math.min(1, 128 / longest));
  if (!coarse.area)
    throw new Error("the mask is empty at the search size; give a larger mask");
  const buf = new Map<Level, Uint8Array>();
  const render = (L: Level, c: CamParams) => {
    let b = buf.get(L);
    if (!b) {
      b = new Uint8Array(L.w * L.h);
      buf.set(L, b);
    }
    evals++;
    silhouette(mesh, centre, c, W, H, L.scale, L.w, L.h, b);
    if (L.win) for (let i = 0; i < b.length; i++) b[i] &= L.win[i];
    return b;
  };
  const clampP = (c: CamParams): CamParams => ({
    ...c,
    el: Math.max(-89.5, Math.min(89.5, c.el)),
    az: wrapDeg(c.az),
    roll: wrapDeg(c.roll),
    fov: Math.max(fmin, Math.min(fmax, c.fov)),
    distance: Math.max(size * 0.51, c.distance),
  });
  // distance, shift and roll from the mask's area, centre and long axis
  const align = (L: Level, c0: CamParams): CamParams => {
    let c = clampP(c0);
    for (let it = 0; it < 4; it++) {
      const r = render(L, c);
      const mo = moments(r, L.w, L.h);
      if (!mo.area) {
        c = clampP({ ...c, distance: c.distance * 1.6 });
        continue;
      }
      const k = Math.sqrt(mo.area / L.area);
      let dr = (L.axis - mo.axis) / D2R;
      dr = ((((dr + 90) % 180) + 180) % 180) - 90;
      c = clampP({
        ...c,
        distance: Math.max(size * 0.51, c.distance * k),
        sx: c.sx + (L.cx - mo.cx) / L.scale,
        sy: c.sy + (L.cy - mo.cy) / L.scale,
        // the long axis says little when the mask is round
        roll: it < 2 ? c.roll + dr * 0.8 : c.roll,
      });
    }
    return c;
  };
  const startDistance = (fov: number) =>
    // the model's size fills about the mask's share of the picture height
    (size / 2 / Math.tan((fov * D2R) / 2)) *
    Math.sqrt(
      (W * H) / Math.max(1, coarse.area / (coarse.scale * coarse.scale)),
    ) *
    0.6;
  // coarse: every direction, a few fields of view
  const fovs = [0.25, 0.5, 0.75].map((k) => fmin + k * (fmax - fmin));
  const dirs: { az: number; el: number }[] = [];
  for (let el = -90 + step; el < 90; el += step)
    for (
      let az = -180;
      az < 180;
      az += step / Math.max(0.25, Math.cos(el * D2R))
    )
      dirs.push({ az, el });
  dirs.push({ az: 0, el: 89 }, { az: 0, el: -89 });
  if (opt.from) dirs.push(opt.from);
  type Cand = { c: CamParams; s: Score };
  const cands: Cand[] = [];
  for (const d of dirs)
    for (const fov of fovs) {
      const c = align(coarse, {
        az: d.az,
        el: d.el,
        roll: 0,
        fov,
        distance: startDistance(fov),
        sx: 0,
        sy: 0,
      });
      cands.push({ c, s: score(coarse, render(coarse, c)) });
    }
  cands.sort((a, b) => a.s.cost - b.s.cost);
  // keep the best few with distinct directions
  const picked: Cand[] = [];
  for (const k of cands) {
    if (picked.length >= 6) break;
    if (picked.every((p) => apart(p.c, k.c) > 20)) picked.push(k);
  }
  if (opt.from) {
    const near = cands.find((k) => apart(k.c, { ...k.c, ...opt.from }) < step);
    if (near && !picked.includes(near)) picked.push(near);
  }
  // refinement at growing sizes
  const finest = Math.min(longest, opt.finest ?? 1024);
  const sizes = [192, 384, finest].filter(
    (s, i, a) => s <= finest && (i === 0 || s > a[i - 1]),
  );
  const levels = sizes.map((s) => level(target, s / longest));
  const refine = (c0: CamParams, L: Level, stepScale: number): Cand => {
    const pxs = 1 / L.scale;
    const steps = [3, 3, 2, 0.03, 4, 6 * pxs, 6 * pxs].map(
      (v) => v * stepScale,
    );
    // size on the picture (focal length over distance) instead of distance: the field of view
    // then moves alone, without the long valley where a wider view and a nearer camera trade off
    const focal = (fov: number) => H / 2 / Math.tan((fov * D2R) / 2);
    const toVec = (c: CamParams) => [
      c.az,
      c.el,
      c.roll,
      Math.log(focal(c.fov) / c.distance),
      c.fov,
      c.sx,
      c.sy,
    ];
    const toCam = (v: number[]): CamParams => {
      const fov = Math.max(fmin, Math.min(fmax, v[4]));
      return clampP({
        az: v[0],
        el: v[1],
        roll: v[2],
        distance: focal(fov) / Math.exp(v[3]),
        fov,
        sx: v[5],
        sy: v[6],
      });
    };
    const f = (v: number[]) => score(L, render(L, toCam(v)), false).cost;
    const best = nelderMead(f, toVec(c0), steps, 160 + 40 * levels.indexOf(L));
    const c = toCam(best);
    return { c, s: score(L, render(L, c)) };
  };
  // fewer candidates at each larger size: 6, then 3, then 2 (the mirror answer stays in)
  const distinct = (list: Cand[], n: number): Cand[] => {
    const out: Cand[] = [];
    for (const k of list)
      if (out.length < n && out.every((o) => apart(o.c, k.c) > 10)) out.push(k);
    return out;
  };
  let finals: Cand[] = picked;
  levels.forEach((L, i) => {
    finals = distinct(finals, [6, 3][i] ?? 2)
      .map((k) => refine(k.c, L, i === 0 ? 1 : 0.5 / i))
      .sort((a, b) => a.s.cost - b.s.cost);
  });
  const top = levels[levels.length - 1];
  const best = finals[0];
  // one more pass on the best at the finest size, then the measures at full size
  const b2 = refine(best.c, top, 0.25);
  const winner = b2.s.cost < best.s.cost ? b2.c : best.c;
  const full = level(target, 1);
  const cut = (r: Uint8Array) => {
    if (full.win) for (let i = 0; i < r.length; i++) r[i] &= full.win[i];
    return r;
  };
  const r = cut(silhouette(mesh, centre, winner, W, H, 1, W, H));
  const meas = measure(full, r);
  const secondC = finals.slice(1).find((k) => apart(k.c, winner) > 10) ?? null;
  let second: CamFit["second"] = null;
  if (secondC) {
    const r2 = cut(silhouette(mesh, centre, secondC.c, W, H, 1, W, H));
    const m2 = measure(full, r2);
    second = {
      params: secondC.c,
      iou: m2.iou,
      meanPx: m2.mean,
      apartDeg: apart(secondC.c, winner),
    };
  }
  return {
    params: winner,
    iou: meas.iou,
    meanPx: meas.mean,
    worstPx: meas.worst,
    gaps: meas.gaps,
    second,
    ms: Math.round(performance.now() - t0),
    evals,
  };
}

/** Overlap and border distances at full size, with the places of the largest gaps. */
export function measure(
  L: Level,
  r: Uint8Array,
): { iou: number; mean: number; worst: number; gaps: Gap[] } {
  const s = score(L, r);
  const rb = borderOf(r, L.w, L.h);
  const rd = edt(rb, L.w, L.h);
  type G = { i: number; d: number; kind: string };
  const all: G[] = [];
  let worst = 0;
  for (let i = 0; i < rb.length; i++)
    if (rb[i]) {
      const d = L.dist[i];
      worst = Math.max(worst, d);
      if (d > 2) all.push({ i, d, kind: "model outside the mask" });
    }
  for (const i of L.border) {
    const d = rd[i];
    worst = Math.max(worst, d);
    if (d > 2) all.push({ i, d, kind: "mask outside the model" });
  }
  all.sort((a, b) => b.d - a.d);
  const gaps: Gap[] = [];
  const minApart = 0.08 * Math.max(L.w, L.h);
  for (const g of all) {
    const x = g.i % L.w;
    const y = (g.i / L.w) | 0;
    if (gaps.some((q) => Math.hypot(q.at[0] - x, q.at[1] - y) < minApart))
      continue;
    gaps.push({ at: [x, y], px: Math.round(g.d * 10) / 10, kind: g.kind });
    if (gaps.length >= 5) break;
  }
  return { iou: s.iou, mean: s.mean, worst, gaps };
}

/** Nelder-Mead minimisation; `steps` sizes the first simplex. */
export function nelderMead(
  f: (v: number[]) => number,
  x0: number[],
  steps: number[],
  iters: number,
): number[] {
  const n = x0.length;
  let pts: number[][] = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] += steps[i];
    pts.push(p);
  }
  let vals = pts.map(f);
  for (let it = 0; it < iters; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
    pts = order.map((i) => pts[i]);
    vals = order.map((i) => vals[i]);
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < n; k++) c[k] += pts[i][k] / n;
    const worst = pts[n];
    const at = (t: number) => c.map((v, k) => v + t * (worst[k] - v));
    const xr = at(-1);
    const fr = f(xr);
    if (fr < vals[0]) {
      const xe = at(-2);
      const fe = f(xe);
      if (fe < fr) {
        pts[n] = xe;
        vals[n] = fe;
      } else {
        pts[n] = xr;
        vals[n] = fr;
      }
    } else if (fr < vals[n - 1]) {
      pts[n] = xr;
      vals[n] = fr;
    } else {
      const xc = at(fr < vals[n] ? -0.5 : 0.5);
      const fc = f(xc);
      if (fc < Math.min(fr, vals[n])) {
        pts[n] = xc;
        vals[n] = fc;
      } else {
        for (let i = 1; i <= n; i++) {
          pts[i] = pts[i].map((v, k) => pts[0][k] + 0.5 * (v - pts[0][k]));
          vals[i] = f(pts[i]);
        }
      }
    }
  }
  let b = 0;
  for (let i = 1; i <= n; i++) if (vals[i] < vals[b]) b = i;
  return pts[b];
}

// ---------------------------------------------------------------- the look service's camera form

export type LookCamera = {
  fov: number;
  position: V3;
  target: V3;
  /** Camera to world, column-major (needed when roll is not 0). */
  matrix?: number[];
  /** Projection, column-major (needed when the picture is shifted). */
  projection?: number[];
};

/** The fitted camera as the look service takes it (`views: [{camera}]` with `reference`). */
export function lookCamera(
  c: CamParams,
  mesh: FitMesh,
  W: number,
  H: number,
): LookCamera {
  const { centre, size } = meshCentre(mesh);
  const B = basisOf(c, centre, W, H);
  const r3 = (v: number) => Math.round(v * 1e5) / 1e5;
  const out: LookCamera = {
    fov: Math.round(c.fov * 100) / 100,
    position: B.P.map(r3) as V3,
    target: centre.map(r3) as V3,
  };
  if (
    Math.abs(c.roll) > 0.01 ||
    Math.abs(c.sx) > 0.01 ||
    Math.abs(c.sy) > 0.01
  ) {
    // three.js camera: x = right, y = up, z = back (towards the viewer)
    const z: V3 = [-B.f[0], -B.f[1], -B.f[2]];
    out.matrix = [
      B.r[0],
      B.r[1],
      B.r[2],
      0,
      B.u[0],
      B.u[1],
      B.u[2],
      0,
      z[0],
      z[1],
      z[2],
      0,
      B.P[0],
      B.P[1],
      B.P[2],
      1,
    ].map((v) => Math.round(v * 1e7) / 1e7);
  }
  if (Math.abs(c.sx) > 0.01 || Math.abs(c.sy) > 0.01) {
    const far = c.distance + size * 1.5;
    const near = Math.max(far / 20000, 1e-4);
    const t = Math.tan((c.fov * D2R) / 2);
    const aspect = W / H;
    // a principal point moved by (sx, sy) px: x_ndc gains 2 sx / W, y_ndc loses 2 sy / H
    const ox = (2 * c.sx) / W;
    const oy = (-2 * c.sy) / H;
    out.projection = [
      1 / (t * aspect),
      0,
      0,
      0,
      0,
      1 / t,
      0,
      0,
      -ox,
      -oy,
      -(far + near) / (far - near),
      -1,
      0,
      0,
      (-2 * far * near) / (far - near),
      0,
    ].map((v) => Math.round(v * 1e7) / 1e7);
  }
  return out;
}
