// Part pairs for the camera fit: a part of the picture (a mask, an outline filled, or one point)
// stated as the same thing as a part of the model (triangles of a region or body, or a landmark).
// The silhouette alone leaves a mirror answer (and, for a long pointed body, a view near the
// horizon); a canopy or a pod on one side is where the two answers differ. The fit adds the
// distance between each pair's picture centre and the projected model part centre to the
// silhouette score, with a robust loss so that one wrong pair does not carry the camera away.
// After the fit every pair is measured with the parts hidden by others taken out (a render with
// depth), so the residual per pair is what the picture shows.

import type { CamParams, FitMesh, V3 } from "./camera.ts";

const D2R = Math.PI / 180;

export type PairPicture =
  | { point: [number, number] }
  /** Coverage 0..255 per picture pixel (full size). */
  | { mask: Uint8Array };

export type PairModel =
  | { point: V3 }
  /** Triangle numbers of the fit mesh that make the part. */
  | { tris: number[] };

export type CamPair = {
  name: string;
  picture: PairPicture;
  model: PairModel;
};

export type PairResult = {
  name: string;
  /** Picture centre of the part (or the point), px. */
  picture: [number, number];
  /** Model part centre as seen (hidden pieces left out), px; null when nothing of it shows. */
  model: [number, number] | null;
  residualPx: number;
  /** Mask pairs: overlap of the model part as seen with the picture's part (0..1). */
  overlap?: number;
  /** Share of the model part hidden by other parts or outside the picture (0..1). */
  hidden?: number;
};

/** Prepared pair: picture centre, and model samples (points with weights). */
export type PreparedPair = {
  name: string;
  centre: [number, number];
  area: number;
  mask?: Uint8Array;
  samples: Float64Array;
  weights: Float64Array;
  tris?: number[];
  /** Offset (px) from the projected centre to the centre as seen, set after a first fit. */
  bias: [number, number];
};

export function preparePairs(
  mesh: FitMesh,
  pairs: CamPair[],
  W: number,
  H: number,
): PreparedPair[] {
  return pairs.map((p) => {
    let centre: [number, number];
    let area = 0;
    let mask: Uint8Array | undefined;
    if ("point" in p.picture) centre = [p.picture.point[0], p.picture.point[1]];
    else {
      mask = p.picture.mask;
      let sx = 0;
      let sy = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (mask[y * W + x] >= 128) {
            area++;
            sx += x;
            sy += y;
          }
      if (!area) throw new Error(`pair "${p.name}": the picture part is empty`);
      centre = [sx / area, sy / area];
    }
    let samples: Float64Array;
    let weights: Float64Array;
    let tris: number[] | undefined;
    if ("point" in p.model) {
      samples = Float64Array.from(p.model.point);
      weights = Float64Array.from([1]);
    } else {
      tris = p.model.tris;
      if (!tris.length)
        throw new Error(`pair "${p.name}": the model part has no triangles`);
      // area-weighted triangle centres, each triangle split in four so large faces spread out
      const pos = mesh.positions;
      const idx = mesh.indices;
      const s: number[] = [];
      const w: number[] = [];
      const bary = [
        [4, 1, 1],
        [1, 4, 1],
        [1, 1, 4],
        [2, 2, 2],
      ];
      for (const t of tris) {
        const a = idx[3 * t];
        const b = idx[3 * t + 1];
        const c = idx[3 * t + 2];
        const A: V3 = [pos[3 * a], pos[3 * a + 1], pos[3 * a + 2]];
        const B: V3 = [pos[3 * b], pos[3 * b + 1], pos[3 * b + 2]];
        const C: V3 = [pos[3 * c], pos[3 * c + 1], pos[3 * c + 2]];
        const u: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
        const v: V3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        const ar =
          0.5 *
          Math.hypot(
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
          );
        if (ar <= 0) continue;
        for (const [i, j, k] of bary) {
          for (let q = 0; q < 3; q++)
            s.push((i * A[q] + j * B[q] + k * C[q]) / 6);
          w.push(ar / 4);
        }
      }
      samples = Float64Array.from(s);
      weights = Float64Array.from(w);
    }
    return {
      name: p.name,
      centre,
      area,
      mask,
      samples,
      weights,
      tris,
      bias: [0, 0],
    };
  });
}

/** A camera as position, right, up, forward, focal length (px) and principal point (px). */
export type Basis = {
  P: V3;
  r: V3;
  u: V3;
  f: V3;
  F: number;
  cx: number;
  cy: number;
};

/**
 * The basis of a camera in the look service's form (position, target, fov; `matrix` when rolled,
 * `projection` when the picture centre is shifted), for a picture of W x H px.
 */
export function basisFromLook(
  look: {
    fov: number;
    position: V3;
    target: V3;
    matrix?: number[];
    projection?: number[];
  },
  W: number,
  H: number,
): Basis {
  const P = look.position;
  let r: V3;
  let u: V3;
  let f: V3;
  if (look.matrix) {
    const m = look.matrix;
    r = [m[0], m[1], m[2]];
    u = [m[4], m[5], m[6]];
    f = [-m[8], -m[9], -m[10]];
  } else {
    const d: V3 = [
      look.target[0] - P[0],
      look.target[1] - P[1],
      look.target[2] - P[2],
    ];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    f = [d[0] / l, d[1] / l, d[2] / l];
    const up: V3 = Math.abs(f[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
    r = [
      f[1] * up[2] - f[2] * up[1],
      f[2] * up[0] - f[0] * up[2],
      f[0] * up[1] - f[1] * up[0],
    ];
    const rl = Math.hypot(r[0], r[1], r[2]) || 1;
    r = [r[0] / rl, r[1] / rl, r[2] / rl];
    u = [
      r[1] * f[2] - r[2] * f[1],
      r[2] * f[0] - r[0] * f[2],
      r[0] * f[1] - r[1] * f[0],
    ];
  }
  const sx = look.projection ? (-look.projection[8] * W) / 2 : 0;
  const sy = look.projection ? (look.projection[9] * H) / 2 : 0;
  const F = H / 2 / Math.tan((look.fov * D2R) / 2);
  return { P, r, u, f, F, cx: W / 2 + sx, cy: H / 2 + sy };
}

/** The camera's basis (same convention as camera.ts). */
export function camBasis(
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
): Basis {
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
  let r: V3 = [
    f[1] * up[2] - f[2] * up[1],
    f[2] * up[0] - f[0] * up[2],
    f[0] * up[1] - f[1] * up[0],
  ];
  const rl = Math.hypot(r[0], r[1], r[2]) || 1;
  r = [r[0] / rl, r[1] / rl, r[2] / rl];
  let u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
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

/** Projected (weighted) centre of a pair's model samples, picture px; null if behind the camera. */
export function projectedCentre(
  B: Basis,
  p: PreparedPair,
): [number, number] | null {
  let sx = 0;
  let sy = 0;
  let sw = 0;
  const s = p.samples;
  for (let i = 0; i < p.weights.length; i++) {
    const vx = s[3 * i] - B.P[0];
    const vy = s[3 * i + 1] - B.P[1];
    const vz = s[3 * i + 2] - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    if (z <= 1e-9) return null;
    const x = vx * B.r[0] + vy * B.r[1] + vz * B.r[2];
    const y = vx * B.u[0] + vy * B.u[1] + vz * B.u[2];
    const w = p.weights[i];
    sx += w * (B.cx + (B.F * x) / z);
    sy += w * (B.cy - (B.F * y) / z);
    sw += w;
  }
  return sw > 0 ? [sx / sw, sy / sw] : null;
}

/**
 * The pairs' share of the score, in picture px: the mean over pairs of a robust distance
 * (c log(1 + d / c), c = 3 % of the picture diagonal), so one wrong pair pulls little once it is
 * far off, while every pair still pulls hard near the answer.
 */
export function pairCost(
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
  pairs: PreparedPair[],
): number {
  if (!pairs.length) return 0;
  const B = camBasis(c, centre, W, H);
  const k = 0.03 * Math.hypot(W, H);
  let s = 0;
  for (const p of pairs) {
    const q = projectedCentre(B, p);
    const d = q
      ? Math.hypot(
          q[0] + p.bias[0] - p.centre[0],
          q[1] + p.bias[1] - p.centre[1],
        )
      : Math.hypot(W, H);
    s += k * Math.log(1 + d / k);
  }
  return s / pairs.length;
}

/**
 * Render with depth: per picture pixel (at `scale`) the number of the nearest triangle's group
 * (`group[t]`, -1 for an occluder that is in no group), or -2 where nothing is.
 */
export function groupRender(
  mesh: FitMesh,
  group: Int32Array,
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
  scale = 1,
): { ids: Int32Array; w: number; h: number } {
  return groupRenderBasis(mesh, group, camBasis(c, centre, W, H), W, H, scale);
}

/** `groupRender` for a camera given as a basis. */
export function groupRenderBasis(
  mesh: FitMesh,
  group: Int32Array,
  B: Basis,
  W: number,
  H: number,
  scale = 1,
): { ids: Int32Array; w: number; h: number } {
  const w = Math.max(1, Math.round(W * scale));
  const h = Math.max(1, Math.round(H * scale));
  const pos = mesh.positions;
  const nv = pos.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const IZ = new Float64Array(nv);
  for (let i = 0; i < nv; i++) {
    const vx = pos[3 * i] - B.P[0];
    const vy = pos[3 * i + 1] - B.P[1];
    const vz = pos[3 * i + 2] - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    const x = vx * B.r[0] + vy * B.r[1] + vz * B.r[2];
    const y = vx * B.u[0] + vy * B.u[1] + vz * B.u[2];
    IZ[i] = z > 1e-9 ? 1 / z : -1;
    X[i] = (B.cx + (B.F * x) / z) * (w / W) - 0.5;
    Y[i] = (B.cy - (B.F * y) / z) * (h / H) - 0.5;
  }
  const ids = new Int32Array(w * h).fill(-2);
  const depth = new Float64Array(w * h);
  const idx = mesh.indices;
  for (let t = 0; t < idx.length / 3; t++) {
    const a = idx[3 * t];
    const b = idx[3 * t + 1];
    const d = idx[3 * t + 2];
    if (IZ[a] <= 0 || IZ[b] <= 0 || IZ[d] <= 0) continue;
    const x0 = X[a];
    const y0 = Y[a];
    const x1 = X[b];
    const y1 = Y[b];
    const x2 = X[d];
    const y2 = Y[d];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area === 0) continue;
    const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2)));
    const maxX = Math.min(w - 1, Math.floor(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2)));
    const maxY = Math.min(h - 1, Math.floor(Math.max(y0, y1, y2)));
    const g = group[t];
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const l1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) / area;
        const l2 = ((x0 - x) * (y1 - y) - (x1 - x) * (y0 - y)) / area;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const iz = l0 * IZ[a] + l1 * IZ[b] + l2 * IZ[d];
        const i = y * w + x;
        if (iz > depth[i]) {
          depth[i] = iz;
          ids[i] = g;
        }
      }
  }
  return { ids, w, h };
}

/**
 * Each pair measured as the picture shows it: the model part's centre as seen (hidden pieces out),
 * its overlap with the picture part, and the residual in px.
 */
export function measurePairs(
  mesh: FitMesh,
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
  pairs: PreparedPair[],
): PairResult[] {
  const nt = mesh.indices.length / 3;
  const group = new Int32Array(nt).fill(-1);
  // a pair whose triangles another pair already holds is measured in its own render
  const shared = new Set<number>();
  pairs.forEach((p, i) => {
    if (!p.tris) return;
    if (p.tris.some((t) => group[t] !== -1)) shared.add(i);
    else for (const t of p.tris) group[t] = i;
  });
  const main = groupRender(mesh, group, c, centre, W, H, 1).ids;
  const B = camBasis(c, centre, W, H);
  return pairs.map((p, i) => {
    let ids = main;
    if (shared.has(i) && p.tris) {
      const own = new Int32Array(nt).fill(-1);
      for (const t of p.tris) own[t] = i;
      ids = groupRender(mesh, own, c, centre, W, H, 1).ids;
    }
    if (!p.tris) {
      const q = projectedCentre(B, p);
      return {
        name: p.name,
        picture: p.centre,
        model: q,
        residualPx: q
          ? Math.hypot(q[0] - p.centre[0], q[1] - p.centre[1])
          : Infinity,
      };
    }
    let n = 0;
    let sx = 0;
    let sy = 0;
    let inter = 0;
    for (let k = 0; k < ids.length; k++) {
      const mine = ids[k] === i;
      if (mine) {
        n++;
        sx += k % W;
        sy += (k / W) | 0;
      }
      if (mine && p.mask && p.mask[k] >= 128) inter++;
    }
    // the whole part (nothing hidden) for the hidden share
    const alone = new Int32Array(nt).fill(-2);
    for (const t of p.tris) alone[t] = 0;
    const solo = groupRender(mesh, alone, c, centre, W, H, 0.25);
    let all = 0;
    for (const v of solo.ids) if (v === 0) all++;
    const hidden = all > 0 ? Math.max(0, 1 - n / (all * 16)) : 1;
    const model: [number, number] | null = n ? [sx / n, sy / n] : null;
    const res: PairResult = {
      name: p.name,
      picture: p.centre,
      model,
      residualPx: model
        ? Math.hypot(model[0] - p.centre[0], model[1] - p.centre[1])
        : Infinity,
      hidden: Math.round(hidden * 100) / 100,
    };
    if (p.mask)
      res.overlap =
        Math.round((inter / Math.max(1, n + p.area - inter)) * 1000) / 1000;
    return res;
  });
}

/**
 * Pairs that disagree with the rest: residual over max(3 x the median residual, 2.5 % of the
 * picture diagonal), or a part that does not show at all.
 */
export function disagreeing(
  results: PairResult[],
  W: number,
  H: number,
): string[] {
  const r = results.map((x) => x.residualPx).filter((v) => Number.isFinite(v));
  const s = r.slice().sort((a, b) => a - b);
  const med = s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
  const lim = Math.max(3 * med, 0.025 * Math.hypot(W, H));
  return results.filter((x) => !(x.residualPx <= lim)).map((x) => x.name);
}

/** Visible-centre minus projected-centre per pair at a camera (the occlusion and perspective bias). */
export function pairBias(
  results: PairResult[],
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
  pairs: PreparedPair[],
): void {
  const B = camBasis(c, centre, W, H);
  pairs.forEach((p, i) => {
    const m = results[i].model;
    const q = projectedCentre(B, p);
    p.bias = m && q && p.tris ? [m[0] - q[0], m[1] - q[1]] : [0, 0];
  });
}

/** Triangles of the regions a name covers: exact, an op id (`<name>:`), or a role (`op:<name>.x`). */
export function trianglesNamed(
  region: ArrayLike<number>,
  regionNames: string[],
  want: string,
): number[] {
  const role = (n: string) => n.slice(n.indexOf(":") + 1);
  const hit = new Set<number>();
  regionNames.forEach((n, i) => {
    if (
      n === want ||
      n.startsWith(`${want}:`) ||
      role(n) === want ||
      role(n).startsWith(`${want}.`) ||
      role(n).startsWith(`${want}-`)
    )
      hit.add(i);
  });
  const out: number[] = [];
  for (let t = 0; t < region.length; t++) if (hit.has(region[t])) out.push(t);
  return out;
}
