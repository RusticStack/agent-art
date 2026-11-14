// The camera of a look picture (a perspective picture of the finished model), in one call.
//
// Start: point pairs (a model point by body, region or face name and a place in its box, or in
// metres, and the picture point), solved by depth.ts's point camera; or, without pairs, a stated
// rough view ("from the upper left front"), searched round by camera.ts's silhouette fit. Then the
// camera is refined on two things the picture shows plainly: the model's outline against the
// picture's subject outline, and the model's strong inner edges (folds over 25 degrees, both faces
// seen) against the picture's edges. The pairs stay in the score with a small weight.
//
// A thin model (its points nearly in one plane) has two cameras that fit the pairs about as well:
// the plane tilted toward the camera one way or the other (the picture's line of sight is the
// mirror). Both are carried through the refinement and the one with the lower outline and edge error
// is kept; the reply names both errors.
//
// The subject mask, unless the caller gives one: the backdrop's colours and the subject's colours
// (each six colours by k-means) are learnt from the picture outside the model's start outline grown
// by a margin, and inside it shrunk by the margin (or outside and inside a stated rough box); each
// pixel goes to the nearer set; specks are dropped, holes filled, and only the parts that touch the
// start outline are kept (other objects on the backdrop are not the subject). After the refinement
// the mask is learnt again from the refined outline and the camera refined once more.
//
// The reply ends with what the camera cannot fix: places where the model's outline and the
// picture's stay apart while the rest fits, named by body, in px and in mm, so a caller fixes the
// model there instead of chasing the camera.

import { readFileSync } from "node:fs";
import { readImage } from "../../base/image.js";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Basis } from "./campairs.ts";
import { camBasis, trianglesNamed } from "./campairs.ts";
import {
  clusterMesh,
  edt,
  fitCameraToMask,
  meshCentre,
  nelderMead,
} from "./camera.ts";
import type { FitMesh } from "./camera.ts";
import { bodyOfRegion, DepthRefusal, solvePointCamera } from "./depth.ts";

type V3 = [number, number, number];
type V2 = [number, number];

const D2R = Math.PI / 180;

export type LookPicture =
  string | { width: number; height: number; data: ArrayLike<number> };

/** A model point: metres, or a body, region or face by name and a place in its box (0..1 per axis, default the centre). */
export type LookPairModel = V3 | { name: string; at?: V3 };

export type LookPair = { name?: string; model: LookPairModel; picture: V2 };

export type LookCameraOptions = {
  /** Point pairs (4 at least) for the start. */
  pairs?: LookPair[];
  /**
   * Without pairs: the rough view, words naming model sides (left +x, right -x, upper/top +y,
   * lower/bottom -y, front +z, back -z), e.g. "upper left front", or a direction [x, y, z] from the
   * model toward the camera.
   */
  from?: string | V3;
  /** How far the view may be from `from`, degrees (default 40). */
  within?: number;
  /** The subject's mask (one byte per picture pixel, 128 and over inside). */
  mask?: Uint8Array;
  /** A rough box round the subject [x0, y0, x1, y1] (picture px), for the mask. */
  box?: [number, number, number, number];
  /** Field of view range, degrees (vertical; default 8 to 90). */
  fov?: [number, number];
  /** Fit the inner edges too (default true). */
  edges?: boolean;
  /** Largest picture side of the last refinement, px (default 1024). */
  finest?: number;
  /**
   * Bodies (or regions) left out of the fit: a part posed or shaped otherwise in the picture than
   * in the model. Their outline, a band round it and their folds do not pull the camera.
   */
  ignore?: string[];
};

/** Per body: the picture shift that brings its outline onto the picture's edges, at the fitted camera. */
export type PartShift = {
  body: string;
  /** Picture px (x right, y down), and its length in px and in mm at the body's depth. */
  shift: V2;
  px: number;
  mm: number;
  /** Mean edge distance of its outline before and after the shift, px. */
  before: number;
  after: number;
  /** Far off the other parts' shifts: posed or shaped otherwise than the model (or the camera fits the others). */
  standsOut: boolean;
  ignored: boolean;
};

export type CameraErrors = {
  /** Outline gap, picture px: median and worst (both ways: model to picture and back). */
  medianPx: number;
  worstPx: number;
  /** Inner edges: share of the model's seen fold samples within 2 px of a picture edge. */
  edgeAgree: number;
  /** Their mean distance to the nearest picture edge, px (cut at 8). */
  edgeMeanPx: number;
  /** Pairs: median residual, px. */
  pairMedianPx: number;
};

export type LookCameraFit = {
  basis: Basis;
  /** Vertical field of view, degrees; focal length in picture px. */
  fov: number;
  focalPx: number;
  /** Camera position, its view direction, and az / el of the camera seen from the model's centre (model axes), roll. */
  pose: { position: V3; forward: V3; az: number; el: number; roll: number };
  errors: CameraErrors;
  /** Pairs: residual px each, and how many agree (within max(3 x the median, 2.5 % of the diagonal)). */
  pairs: { name: string; px: number; agrees: boolean }[];
  pairsAgree: number;
  /** The two mirror cameras of a thin model: their errors, which is kept, and how far apart they look. */
  mirror: {
    kept: "start" | "mirror";
    start: CameraErrors;
    mirror: CameraErrors;
    apartDeg: number;
  };
  /** Where the model's shape differs from the picture (the camera cannot fix these). */
  shape: { body: string; at: V2; px: number; mm: number; kind: string }[];
  /** Per body, the shift its outline would need (largest first); the parts left out of the fit. */
  parts: PartShift[];
  ignored: string[];
  /** The subject mask used (one byte per picture pixel) and how it was found. */
  mask: Uint8Array;
  maskMethod: string;
  /** The camera in the look service's form (fov, position, target, matrix, projection), for references. */
  look: {
    fov: number;
    position: V3;
    target: V3;
    matrix: number[];
    projection: number[];
    aspect: number;
    size_px: V2;
  };
  ms: number;
  stages: Record<string, number>;
  lines: string[];
  text: string;
};

// ---------------------------------------------------------------- small vector help

const sub = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: ArrayLike<number>): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const scale3 = (a: ArrayLike<number>, k: number): V3 => [
  a[0] * k,
  a[1] * k,
  a[2] * k,
];
const add = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
/** Rotation of v about the unit axis k by angle a (radians). */
function rot(v: ArrayLike<number>, k: V3, a: number): V3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const kv = cross(k, v);
  const kd = dot(k, v) * (1 - c);
  return [
    v[0] * c + kv[0] * s + k[0] * kd,
    v[1] * c + kv[1] * s + k[1] * kd,
    v[2] * c + kv[2] * s + k[2] * kd,
  ];
}
const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1];
};
const r1 = (v: number) => Math.round(v * 10) / 10;

/** A picture point of a model point, or null behind the camera. */
export function projectBasis(B: Basis, X: ArrayLike<number>): V2 | null {
  const v = sub(X, B.P);
  const z = dot(v, B.f);
  if (z <= 1e-9) return null;
  return [B.cx + (B.F * dot(v, B.r)) / z, B.cy - (B.F * dot(v, B.u)) / z];
}

/** A basis for a picture scaled by s. */
const scaled = (B: Basis, s: number): Basis => ({
  ...B,
  F: B.F * s,
  cx: B.cx * s,
  cy: B.cy * s,
});

// ---------------------------------------------------------------- the picture

/**
 * The picture: colour, luminance, and a colour feature for the mask that holds under shadow: hue
 * as chroma over brightness (a mat in shadow keeps its hue), brightness weighted down.
 */
type Pic = {
  W: number;
  H: number;
  rgb: Float32Array;
  lum: Float32Array;
  feat: Float32Array;
};

function readPic(p: LookPicture): Pic {
  const img =
    typeof p === "string" ? readImage(new Uint8Array(readFileSync(p))) : p;
  const W = img?.width;
  const H = img?.height;
  if (!(W > 0 && H > 0 && img.data && img.data.length % (W * H) === 0))
    throw new Error(
      "cameraFromLook: the picture is a file path or { width, height, data } (data has 1 to 4 bytes per pixel)",
    );
  const ch = img.data.length / (W * H);
  const rgb = new Float32Array(W * H * 3);
  const lum = new Float32Array(W * H);
  const feat = new Float32Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    for (let c = 0; c < 3; c++)
      rgb[3 * i + c] = img.data[i * ch + Math.min(c, ch - 1)];
    const l =
      0.299 * rgb[3 * i] + 0.587 * rgb[3 * i + 1] + 0.114 * rgb[3 * i + 2];
    lum[i] = l;
    const k = 120 / (l + 25);
    feat[3 * i] = (rgb[3 * i] - l) * k;
    feat[3 * i + 1] = (rgb[3 * i + 2] - l) * k;
    feat[3 * i + 2] = l * 0.35;
  }
  return { W, H, rgb, lum, feat };
}

// ---------------------------------------------------------------- renders

/** Coverage of the mesh through a basis into w x h (pixel centres at i + 0.5). */
function cover(
  m: FitMesh,
  B: Basis,
  w: number,
  h: number,
  out: Uint8Array,
  box: number[] = [0, 0, 0, 0],
): number[] {
  // clear only the last box
  if (box[2] >= box[0] && box[3] > 0)
    for (let y = box[1]; y <= box[3]; y++)
      out.fill(0, y * w + box[0], y * w + box[2] + 1);
  else out.fill(0);
  let bx0 = w;
  let by0 = h;
  let bx1 = -1;
  let by1 = -1;
  const P = m.positions;
  const nv = P.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const ok = new Uint8Array(nv);
  for (let i = 0; i < nv; i++) {
    const vx = P[3 * i] - B.P[0];
    const vy = P[3 * i + 1] - B.P[1];
    const vz = P[3 * i + 2] - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    if (z <= 1e-9) continue;
    ok[i] = 1;
    X[i] = B.cx + (B.F * (vx * B.r[0] + vy * B.r[1] + vz * B.r[2])) / z - 0.5;
    Y[i] = B.cy - (B.F * (vx * B.u[0] + vy * B.u[1] + vz * B.u[2])) / z - 0.5;
  }
  const T = m.indices;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t];
    const b = T[t + 1];
    const d = T[t + 2];
    if (!ok[a] || !ok[b] || !ok[d]) continue;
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
    const ia = 1 / area;
    if (minX < bx0) bx0 = minX;
    if (minY < by0) by0 = minY;
    if (maxX > bx1) bx1 = maxX;
    if (maxY > by1) by1 = maxY;
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const l1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) * ia;
        if (l1 < -1e-9) continue;
        const l2 = ((x0 - x) * (y1 - y) - (x1 - x) * (y0 - y)) * ia;
        if (l2 < -1e-9 || 1 - l1 - l2 < -1e-9) continue;
        out[y * w + x] = 1;
      }
  }
  box[0] = bx0;
  box[1] = by0;
  box[2] = bx1;
  box[3] = by1;
  return box;
}

/** Nearest triangle per pixel (and 1 / depth along the view axis), -1 where nothing is. */
export function triRender(
  m: FitMesh,
  B: Basis,
  w: number,
  h: number,
): { tri: Int32Array; iz: Float64Array } {
  const P = m.positions;
  const nv = P.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const IZ = new Float64Array(nv);
  for (let i = 0; i < nv; i++) {
    const v = [P[3 * i] - B.P[0], P[3 * i + 1] - B.P[1], P[3 * i + 2] - B.P[2]];
    const z = dot(v, B.f);
    IZ[i] = z > 1e-9 ? 1 / z : -1;
    X[i] = B.cx + (B.F * dot(v, B.r)) / z - 0.5;
    Y[i] = B.cy - (B.F * dot(v, B.u)) / z - 0.5;
  }
  const tri = new Int32Array(w * h).fill(-1);
  const iz = new Float64Array(w * h);
  const T = m.indices;
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[3 * t];
    const b = T[3 * t + 1];
    const d = T[3 * t + 2];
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
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const l1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) / area;
        const l2 = ((x0 - x) * (y1 - y) - (x1 - x) * (y0 - y)) / area;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const v = l0 * IZ[a] + l1 * IZ[b] + l2 * IZ[d];
        const i = y * w + x;
        if (v > iz[i]) {
          iz[i] = v;
          tri[i] = t;
        }
      }
  }
  return { tri, iz };
}

/** Border pixels of a 0/1 mask (inside pixels with an outside 4-neighbour or at the picture edge). */
function borderOf(m: Uint8Array, w: number, h: number): Uint8Array {
  const b = new Uint8Array(w * h);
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
        b[i] = 1;
    }
  return b;
}

// ---------------------------------------------------------------- the subject mask

/** Grow (r > 0) or shrink (r < 0) a 0/1 mask by |r| px (round, by distance). */
function grow(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const out = new Uint8Array(w * h);
  if (r >= 0) {
    const d = edt(m, w, h);
    for (let i = 0; i < w * h; i++) out[i] = d[i] <= r ? 1 : 0;
  } else {
    const inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = m[i] ? 0 : 1;
    const d = edt(inv, w, h);
    for (let i = 0; i < w * h; i++) out[i] = d[i] > -r ? 1 : 0;
  }
  return out;
}

/** k-means centres of colours (seeded, farthest-point start). */
function kmeans(px: Float32Array, n: number, k: number): Float32Array {
  const C = new Float32Array(k * 3);
  if (!n) return C;
  // farthest-point start from the first sample
  const dmin = new Float32Array(n).fill(Infinity);
  let pick = 0;
  for (let c = 0; c < k; c++) {
    for (let q = 0; q < 3; q++) C[3 * c + q] = px[3 * pick + q];
    let far = 0;
    for (let i = 0; i < n; i++) {
      const d =
        (px[3 * i] - C[3 * c]) ** 2 +
        (px[3 * i + 1] - C[3 * c + 1]) ** 2 +
        (px[3 * i + 2] - C[3 * c + 2]) ** 2;
      if (d < dmin[i]) dmin[i] = d;
      if (dmin[i] > far) {
        far = dmin[i];
        pick = i;
      }
    }
  }
  const lab = new Int32Array(n);
  for (let it = 0; it < 8; it++) {
    const S = new Float64Array(k * 4);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < k; c++) {
        const d =
          (px[3 * i] - C[3 * c]) ** 2 +
          (px[3 * i + 1] - C[3 * c + 1]) ** 2 +
          (px[3 * i + 2] - C[3 * c + 2]) ** 2;
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      lab[i] = best;
      S[4 * best] += px[3 * i];
      S[4 * best + 1] += px[3 * i + 1];
      S[4 * best + 2] += px[3 * i + 2];
      S[4 * best + 3]++;
    }
    for (let c = 0; c < k; c++)
      if (S[4 * c + 3])
        for (let q = 0; q < 3; q++) C[3 * c + q] = S[4 * c + q] / S[4 * c + 3];
  }
  return C;
}

function nearest(C: Float32Array, r: number, g: number, b: number): number {
  let bd = Infinity;
  for (let c = 0; c < C.length / 3; c++) {
    const d =
      (r - C[3 * c]) ** 2 + (g - C[3 * c + 1]) ** 2 + (b - C[3 * c + 2]) ** 2;
    if (d < bd) bd = d;
  }
  return Math.sqrt(bd);
}

/** Connected parts (4-neighbour) of a 0/1 mask: label per pixel (-1 outside) and sizes. */
function parts(m: Uint8Array, w: number, h: number) {
  const lab = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || lab[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    lab[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      n++;
      const x = i % w;
      const y = (i - x) / w;
      const nb = [
        x > 0 ? i - 1 : -1,
        x < w - 1 ? i + 1 : -1,
        y > 0 ? i - w : -1,
        y < h - 1 ? i + w : -1,
      ];
      for (const j of nb)
        if (j >= 0 && m[j] && lab[j] < 0) {
          lab[j] = id;
          stack.push(j);
        }
    }
    sizes.push(n);
  }
  return { lab, sizes };
}

/**
 * The subject against a patterned backdrop: colours learnt outside `outsideOf` (the backdrop) and
 * inside `insideOf` (the subject); each pixel in `band` goes to the nearer set; pixels outside the
 * band are backdrop. Specks dropped, holes filled, parts touching `insideOf` kept.
 */
function subjectMask(
  pic: Pic,
  insideOf: Uint8Array,
  outsideOf: Uint8Array,
  band: Uint8Array,
  prior?: Uint8Array,
): Uint8Array {
  const { W, H } = pic;
  const rgb = pic.feat;
  const take = (sel: Uint8Array, most: number) => {
    let n = 0;
    for (let i = 0; i < W * H; i++) if (sel[i]) n++;
    const step = Math.max(1, Math.floor(n / most));
    const out = new Float32Array(Math.ceil(n / step) * 3);
    let k = 0;
    let c = 0;
    for (let i = 0; i < W * H; i++)
      if (sel[i] && c++ % step === 0 && k < out.length / 3) {
        out[3 * k] = rgb[3 * i];
        out[3 * k + 1] = rgb[3 * i + 1];
        out[3 * k + 2] = rgb[3 * i + 2];
        k++;
      }
    return { px: out, n: k };
  };
  const bg = take(outsideOf, 20000);
  const fg = take(insideOf, 20000);
  const Cb = kmeans(bg.px, bg.n, 8);
  const Cf = kmeans(fg.px, fg.n, 8);
  const m = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (!band[i]) continue;
    const r = rgb[3 * i];
    const g = rgb[3 * i + 1];
    const b = rgb[3 * i + 2];
    m[i] = nearest(Cf, r, g, b) < nearest(Cb, r, g, b) ? 1 : 0;
  }
  // a 3 x 3 majority to drop single pixels
  const sm = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      let s = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) s += m[(y + j) * W + x + i];
      sm[y * W + x] = s >= 5 ? 1 : 0;
    }
  // parts touching the inside kept
  const P = parts(sm, W, H);
  const keep = new Uint8Array(P.sizes.length);
  for (let i = 0; i < W * H; i++)
    if (insideOf[i] && P.lab[i] >= 0) keep[P.lab[i]] = 1;
  const kept = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++)
    if (P.lab[i] >= 0 && keep[P.lab[i]]) kept[i] = 1;
  // closed by 3 px (a thin dark seam must not join a hole to the backdrop)
  const out = grow(grow(kept, W, H, 3), W, H, -3);
  // holes filled: background parts not touching the picture border
  const inv = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) inv[i] = out[i] ? 0 : 1;
  const Q = parts(inv, W, H);
  const open = new Uint8Array(Q.sizes.length);
  for (let x = 0; x < W; x++) {
    if (Q.lab[x] >= 0) open[Q.lab[x]] = 1;
    if (Q.lab[(H - 1) * W + x] >= 0) open[Q.lab[(H - 1) * W + x]] = 1;
  }
  for (let y = 0; y < H; y++) {
    if (Q.lab[y * W] >= 0) open[Q.lab[y * W]] = 1;
    if (Q.lab[y * W + W - 1] >= 0) open[Q.lab[y * W + W - 1]] = 1;
  }
  // only small holes: an opening of the subject (a trigger guard, a frame) shows the backdrop
  let area = 0;
  for (let i = 0; i < W * H; i++) area += out[i];
  const small = Math.max(16, 0.004 * area);
  // a hole lying inside the model's refined render (shrunk) is a part of the subject whose colour
  // the backdrop shares (a red accent, a dark grip): filled too; the outline stays the colours'
  const inPrior = new Float64Array(Q.sizes.length);
  if (prior)
    for (let i = 0; i < W * H; i++)
      if (Q.lab[i] >= 0 && prior[i]) inPrior[Q.lab[i]]++;
  for (let i = 0; i < W * H; i++) {
    const q = Q.lab[i];
    if (
      q >= 0 &&
      !open[q] &&
      (Q.sizes[q] < small || inPrior[q] >= 0.8 * Q.sizes[q])
    )
      out[i] = 1;
  }
  return out;
}

// ---------------------------------------------------------------- picture edges

/** Edge pixels: colour gradient (Sobel, largest channel) over a threshold, thinned to its ridge. */
function pictureEdges(rgb: Float32Array, w: number, h: number): Uint8Array {
  const mag = new Float32Array(w * h);
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      let best = 0;
      let bx = 0;
      let by = 0;
      for (let c = 0; c < 3; c++) {
        const p = (j: number, i: number) => rgb[3 * ((y + j) * w + x + i) + c];
        const sx =
          p(-1, 1) +
          2 * p(0, 1) +
          p(1, 1) -
          p(-1, -1) -
          2 * p(0, -1) -
          p(1, -1);
        const sy =
          p(1, -1) +
          2 * p(1, 0) +
          p(1, 1) -
          p(-1, -1) -
          2 * p(-1, 0) -
          p(-1, 1);
        const m = sx * sx + sy * sy;
        if (m > best) {
          best = m;
          bx = sx;
          by = sy;
        }
      }
      const i = y * w + x;
      mag[i] = Math.sqrt(best) / 8;
      gx[i] = bx;
      gy[i] = by;
    }
  const out = new Uint8Array(w * h);
  const T = 10;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m < T) continue;
      // thinned: a maximum across the edge (the gradient direction, rounded to 8 ways)
      const a = Math.atan2(gy[i], gx[i]);
      const dx = Math.round(Math.cos(a));
      const dy = Math.round(Math.sin(a));
      if (m >= mag[i + dy * w + dx] && m >= mag[i - dy * w - dx]) out[i] = 1;
    }
  return out;
}

// ---------------------------------------------------------------- levels

type Level = {
  s: number;
  w: number;
  h: number;
  mask: Uint8Array;
  /** Distance to the mask's border, level px. */
  dMask: Float32Array;
  maskBorder: Int32Array;
  /** Distance to the nearest picture edge, level px. */
  dEdge: Float32Array | null;
  area: number;
};

function shrinkPic(
  pic: Pic,
  s: number,
): { w: number; h: number; rgb: Float32Array } {
  const w = Math.max(8, Math.round(pic.W * s));
  const h = Math.max(8, Math.round(pic.H * s));
  if (w === pic.W && h === pic.H) return { w, h, rgb: pic.rgb };
  const rgb = new Float32Array(w * h * 3);
  const cnt = new Float32Array(w * h);
  for (let y = 0; y < pic.H; y++) {
    const ly = Math.min(h - 1, Math.floor((y * h) / pic.H));
    for (let x = 0; x < pic.W; x++) {
      const lx = Math.min(w - 1, Math.floor((x * w) / pic.W));
      const j = ly * w + lx;
      const i = y * pic.W + x;
      rgb[3 * j] += pic.rgb[3 * i];
      rgb[3 * j + 1] += pic.rgb[3 * i + 1];
      rgb[3 * j + 2] += pic.rgb[3 * i + 2];
      cnt[j]++;
    }
  }
  for (let j = 0; j < w * h; j++)
    if (cnt[j]) for (let c = 0; c < 3; c++) rgb[3 * j + c] /= cnt[j];
  return { w, h, rgb };
}

function makeLevel(
  pic: Pic,
  mask: Uint8Array,
  s: number,
  edges: boolean,
): Level {
  const sp = shrinkPic(pic, s);
  const { w, h } = sp;
  const sx = w / pic.W;
  const sy = h / pic.H;
  const m = new Uint8Array(w * h);
  const cnt = new Float32Array(w * h);
  const sum = new Float32Array(w * h);
  for (let y = 0; y < pic.H; y++) {
    const ly = Math.min(h - 1, Math.floor(y * sy));
    for (let x = 0; x < pic.W; x++) {
      const j = ly * w + Math.min(w - 1, Math.floor(x * sx));
      cnt[j]++;
      if (mask[y * pic.W + x]) sum[j]++;
    }
  }
  let area = 0;
  for (let j = 0; j < w * h; j++) {
    m[j] = cnt[j] && sum[j] / cnt[j] >= 0.5 ? 1 : 0;
    area += m[j];
  }
  const b = borderOf(m, w, h);
  const border: number[] = [];
  for (let i = 0; i < w * h; i++) if (b[i]) border.push(i);
  let dEdge: Float32Array | null = null;
  if (edges) dEdge = edt(pictureEdges(sp.rgb, w, h), w, h);
  return {
    s: (sx + sy) / 2,
    w,
    h,
    mask: m,
    dMask: edt(b, w, h),
    maskBorder: Int32Array.from(border),
    dEdge,
    area,
  };
}

// ---------------------------------------------------------------- camera parameters

/**
 * A camera near a start, by seven numbers: turn of the view about the model centre (az, el, roll
 * in degrees, about the start's own up, right and view axes), distance as a log ratio, the focal
 * length as a log ratio, and where the model centre lands (px from the start's place). The
 * principal point stays at the picture centre.
 */
function camOf(B0: Basis, C: V3, v: number[]): Basis {
  // the start's place of C
  let P = sub(B0.P, C);
  let r: V3 = [...B0.r];
  let u: V3 = [...B0.u];
  let f: V3 = [...B0.f];
  const turn = (k: V3, a: number) => {
    P = rot(P, k, a);
    r = rot(r, k, a);
    u = rot(u, k, a);
    f = rot(f, k, a);
  };
  turn(unit(B0.u), v[0] * D2R);
  turn(unit(r), v[1] * D2R);
  // roll about the line from the camera to the centre
  const dC = unit(scale3(P, -1));
  turn(dC, v[2] * D2R);
  P = scale3(P, Math.exp(v[3]));
  // distance and focal length move together (v3: perspective at the same size; v4: size)
  const F = B0.F * Math.exp(v[3] + v[4]);
  // the centre's picture place moved by (v5, v6) px: tilt the axes about the camera
  const c0 = projectBasis(
    { P: add(P, C), r, u, f, F, cx: B0.cx, cy: B0.cy },
    C,
  );
  if (c0) {
    const want: V2 = [c0[0] + v[5], c0[1] + v[6]];
    const ray = (q: V2) =>
      unit(
        add(
          add(f, scale3(r, (q[0] - B0.cx) / F)),
          scale3(u, -(q[1] - B0.cy) / F),
        ),
      );
    const a = ray(c0);
    const b = ray(want);
    // the turn that takes the ray of want onto the ray of c0 (the axes turn the other way)
    const k = cross(b, a);
    const sn = Math.hypot(k[0], k[1], k[2]);
    if (sn > 1e-12) {
      const ang = Math.atan2(sn, dot(a, b));
      const ku = scale3(k, 1 / sn);
      r = rot(r, ku, ang);
      u = rot(u, ku, ang);
      f = rot(f, ku, ang);
    }
  }
  return { P: add(P, C), r, u, f, F, cx: B0.cx, cy: B0.cy };
}

/** The mirror camera of a thin subject: its plane tilted the other way across the line of sight. */
function mirrorOf(B: Basis, C: V3, n0: V3): Basis {
  const d = unit(sub(C, B.P));
  let n = n0;
  if (dot(n, d) > 0) n = scale3(n, -1);
  const nd = dot(n, d);
  const n2 = unit(sub(scale3(d, 2 * nd), n));
  const k = cross(n, n2);
  const sn = Math.hypot(k[0], k[1], k[2]);
  if (sn < 1e-9) return B;
  const ang = Math.atan2(sn, dot(n, n2));
  const ku = scale3(k, 1 / sn);
  // the object turned by R about C is the camera turned by R^-1 about C
  const P = add(C, rot(sub(B.P, C), ku, -ang));
  return {
    ...B,
    P,
    r: rot(B.r, ku, -ang),
    u: rot(B.u, ku, -ang),
    f: rot(B.f, ku, -ang),
  };
}

/** Angle between two cameras' views of the model (directions from the centre), degrees. */
function viewApart(a: Basis, b: Basis, C: V3): number {
  const p = unit(sub(a.P, C));
  const q = unit(sub(b.P, C));
  return Math.acos(Math.max(-1, Math.min(1, dot(p, q)))) / D2R;
}

// ---------------------------------------------------------------- the model's folds

type Folds = {
  /** Sample points (3 per sample) on fold edges, and the two faces' normals (6 per sample). */
  X: Float64Array;
  N: Float32Array;
  /** Triangle pair per sample. */
  T: Int32Array;
  n: number;
};

function foldSamples(mesh: RegionMesh, step: number, foldDeg = 25): Folds {
  const P = mesh.positions;
  const Tr = mesh.triangles;
  const nt = Tr.length / 3;
  const key = new Map<string, number>();
  const weld = new Int32Array(P.length / 3);
  const q = 1e-7;
  let nw = 0;
  for (let i = 0; i < P.length / 3; i++) {
    const k = `${Math.round(P[3 * i] / q)},${Math.round(P[3 * i + 1] / q)},${Math.round(P[3 * i + 2] / q)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = nw++;
      key.set(k, id);
    }
    weld[i] = id;
  }
  const nrm = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    const a = 3 * Tr[3 * t];
    const b = 3 * Tr[3 * t + 1];
    const c = 3 * Tr[3 * t + 2];
    const n = unit(
      cross(
        [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]],
        [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]],
      ),
    );
    nrm[3 * t] = n[0];
    nrm[3 * t + 1] = n[1];
    nrm[3 * t + 2] = n[2];
  }
  const emap = new Map<number, number[]>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = weld[Tr[3 * t + k]];
      const b = weld[Tr[3 * t + ((k + 1) % 3)]];
      if (a === b) continue;
      const e = Math.min(a, b) * nw + Math.max(a, b);
      const l = emap.get(e);
      if (l) l.push(t, Tr[3 * t + k], Tr[3 * t + ((k + 1) % 3)]);
      else emap.set(e, [t, Tr[3 * t + k], Tr[3 * t + ((k + 1) % 3)]]);
    }
  const cosF = Math.cos(foldDeg * D2R);
  const X: number[] = [];
  const N: number[] = [];
  const T: number[] = [];
  for (const l of emap.values()) {
    if (l.length !== 6) continue;
    const t0 = l[0];
    const t1 = l[3];
    const c = dot(
      nrm.subarray(3 * t0, 3 * t0 + 3),
      nrm.subarray(3 * t1, 3 * t1 + 3),
    );
    if (c > cosF) continue;
    const A = [P[3 * l[1]], P[3 * l[1] + 1], P[3 * l[1] + 2]];
    const Bv = [P[3 * l[2]], P[3 * l[2] + 1], P[3 * l[2] + 2]];
    const len = Math.hypot(Bv[0] - A[0], Bv[1] - A[1], Bv[2] - A[2]);
    const k = Math.max(1, Math.round(len / step));
    for (let j = 0; j < k; j++) {
      const s = (j + 0.5) / k;
      X.push(
        A[0] + s * (Bv[0] - A[0]),
        A[1] + s * (Bv[1] - A[1]),
        A[2] + s * (Bv[2] - A[2]),
      );
      for (const t of [t0, t1])
        N.push(nrm[3 * t], nrm[3 * t + 1], nrm[3 * t + 2]);
      T.push(t0, t1);
    }
  }
  return {
    X: Float64Array.from(X),
    N: Float32Array.from(N),
    T: Int32Array.from(T),
    n: X.length / 3,
  };
}

/** Fold samples seen at a camera: both faces turned to it and the point not behind another surface. */
function seenFolds(
  F: Folds,
  B: Basis,
  R: { tri: Int32Array; iz: Float64Array },
  w: number,
  h: number,
): Int32Array {
  const out: number[] = [];
  for (let i = 0; i < F.n; i++) {
    const X = F.X.subarray(3 * i, 3 * i + 3);
    const toCam = sub(B.P, X);
    if (dot(F.N.subarray(6 * i, 6 * i + 3), toCam) <= 0) continue;
    if (dot(F.N.subarray(6 * i + 3, 6 * i + 6), toCam) <= 0) continue;
    const p = projectBasis(B, X);
    if (!p) continue;
    const x = Math.floor(p[0]);
    const y = Math.floor(p[1]);
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    const z = dot(sub(X, B.P), B.f);
    let least = Infinity;
    for (let j = -1; j <= 1; j++)
      for (let k = -1; k <= 1; k++) {
        const v = R.iz[(y + j) * w + x + k];
        if (v > 0) least = Math.min(least, v);
      }
    if (Number.isFinite(least) && 1 / z < least * (1 - 0.01)) continue;
    // a fold on the outline is the outline's, not an inner edge
    let inside = true;
    for (let j = -2; j <= 2 && inside; j += 2)
      for (let k = -2; k <= 2; k += 2) {
        const yy = Math.min(h - 1, Math.max(0, y + j));
        const xx = Math.min(w - 1, Math.max(0, x + k));
        if (R.tri[yy * w + xx] < 0) {
          inside = false;
          break;
        }
      }
    if (inside) out.push(i);
  }
  return Int32Array.from(out);
}

// ---------------------------------------------------------------- scores

type Scorer = {
  L: Level;
  mesh: FitMesh;
  buf: Uint8Array;
  /** The last render's box (cleared before the next). */
  box: number[];
  seen: Int32Array | null;
  folds: Folds | null;
  pairs: { X: V3; p: V2 }[];
  pairW: number;
  edgeW: number;
  diag: number;
  /** Outline distances are cut at this many picture px (a shape difference pulls no further). */
  cutPx: number;
  /** Level pixels round the parts left out: no outline there pulls. */
  zone?: Uint8Array | null;
  /** Fold samples of the parts left out. */
  skipFold?: Uint8Array | null;
};

/** Outline gap both ways (mean of the cut distances, level px), with an area term. */
function outlineCost(S: Scorer, B: Basis): number {
  const { L } = S;
  const Bs = scaled(B, L.s);
  const bb = cover(S.mesh, Bs, L.w, L.h, S.buf, S.box);
  const b = S.buf;
  const w = L.w;
  const h = L.h;
  const cut = Math.max(2, S.cutPx * L.s);
  let s1 = 0;
  let n1 = 0;
  let inter = 0;
  let mine = 0;
  const zone = S.zone;
  for (let y = Math.max(0, bb[1]); y <= Math.min(h - 1, bb[3]); y++)
    for (let x = Math.max(0, bb[0]); x <= Math.min(w - 1, bb[2]); x++) {
      const i = y * w + x;
      if (!b[i]) continue;
      mine++;
      if (L.mask[i]) inter++;
      if (zone && zone[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !b[i - 1] ||
        !b[i + 1] ||
        !b[i - w] ||
        !b[i + w]
      ) {
        s1 += Math.min(cut, L.dMask[i]);
        n1++;
      }
    }
  if (!n1) return 1e6;
  // the mask's border to the model: distance from each mask border pixel to the render, outside it
  // only (a pixel inside the render is at 0); measured by a short search, cut
  let s2 = 0;
  const nb = L.maskBorder.length;
  const stride = Math.max(1, Math.floor(nb / 1500));
  let n2 = 0;
  const R = Math.ceil(Math.min(cut, 12));
  for (let k = 0; k < nb; k += stride) {
    const i = L.maskBorder[k];
    if (zone && zone[i]) continue;
    n2++;
    if (b[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    let best = cut;
    for (let rr = 1; rr <= R && best > rr; rr++) {
      for (let j = -rr; j <= rr; j++) {
        const cands = [
          [x + j, y - rr],
          [x + j, y + rr],
          [x - rr, y + j],
          [x + rr, y + j],
        ];
        for (const [xx, yy] of cands)
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && b[yy * w + xx]) {
            const d = Math.hypot(xx - x, yy - y);
            if (d < best) best = d;
          }
      }
    }
    s2 += best;
  }
  const iou = inter / Math.max(1, mine + L.area - inter);
  // the overlap term guides a far start; near the answer it would let a shape difference pull
  const k = S.cutPx > 15 ? 0.25 : 0.03;
  return (
    (s1 / n1 + s2 / Math.max(1, n2)) / 2 / L.s +
    (k * Math.sqrt(w * h) * (1 - iou)) / L.s
  );
}

function edgeCost(S: Scorer, B: Basis): number {
  if (!S.seen || !S.folds || !S.L.dEdge || !S.seen.length) return 0;
  const { L } = S;
  const Bs = scaled(B, L.s);
  // Geman-McClure: a fold near a picture edge pulls hard, one far from any (a fold the light does
  // not show, a part shaped otherwise) costs the same wherever it goes and so pulls nothing. A cut
  // distance alone (min(d, 8 px)) let those folds, often most of them, flatten the term.
  let s = 0;
  let n = 0;
  const cut = 8 * L.s;
  const sg2 = (EDGE_SIGMA_PX * L.s) ** 2;
  const dEdge = L.dEdge!;
  const skip = S.skipFold;
  for (const i of S.seen) {
    if (skip && skip[i]) continue;
    const p = projectBasis(Bs, S.folds.X.subarray(3 * i, 3 * i + 3));
    if (!p) continue;
    const x = Math.floor(p[0]);
    const y = Math.floor(p[1]);
    if (x < 0 || y < 0 || x >= L.w || y >= L.h) {
      s += cut;
      n++;
      continue;
    }
    const d = dEdge[y * L.w + x];
    s += (cut * d * d) / (d * d + sg2);
    n++;
  }
  return n ? s / n / L.s : 0;
}

function pairsCost(S: Scorer, B: Basis): number {
  if (!S.pairs.length || !S.pairW) return 0;
  const c = 0.02 * S.diag;
  let s = 0;
  for (const q of S.pairs) {
    const p = projectBasis(B, q.X);
    const d = p ? Math.hypot(p[0] - q.p[0], p[1] - q.p[1]) : S.diag;
    s += c * Math.log(1 + d / c);
  }
  return s / S.pairs.length;
}

/** The inner-edge kernel's width, picture px, and the term's weight against the outline. */
const EDGE_SIGMA_PX = 2.5;
const EDGE_WEIGHT = 1.5;

let EVALS = 0;
const totalCost = (S: Scorer, B: Basis) =>
  (EVALS++, 0) +
  outlineCost(S, B) +
  S.edgeW * edgeCost(S, B) +
  S.pairW * pairsCost(S, B);

// ---------------------------------------------------------------- measures

function measureAt(
  mesh: RegionMesh,
  fm: FitMesh,
  pic: Pic,
  L: Level,
  B: Basis,
  folds: Folds | null,
  pairs: { name: string; X: V3; p: V2 }[],
  zone: Uint8Array | null = null,
  skipFold: Uint8Array | null = null,
): CameraErrors & {
  gaps: { i: number; d: number; kind: string }[];
  render: { tri: Int32Array; iz: Float64Array };
} {
  const Bs = scaled(B, L.s);
  const R = triRender(fm, Bs, L.w, L.h);
  const m = new Uint8Array(L.w * L.h);
  for (let i = 0; i < m.length; i++) m[i] = R.tri[i] >= 0 ? 1 : 0;
  const mb = borderOf(m, L.w, L.h);
  const dm = edt(mb, L.w, L.h);
  const all: number[] = [];
  const gaps: { i: number; d: number; kind: string }[] = [];
  for (let i = 0; i < m.length; i++)
    if (mb[i] && !(zone && zone[i])) {
      const d = L.dMask[i] / L.s;
      all.push(d);
      gaps.push({ i, d, kind: "model past the picture's outline" });
    }
  for (const i of L.maskBorder) {
    if (zone && zone[i]) continue;
    const d = dm[i] / L.s;
    all.push(d);
    gaps.push({ i, d, kind: "picture's outline past the model" });
  }
  let edgeAgree = 0;
  let edgeMeanPx = 0;
  if (folds && L.dEdge) {
    const seen = seenFolds(folds, Bs, R, L.w, L.h).filter(
      (i) => !(skipFold && skipFold[i]),
    );
    let ok = 0;
    let s = 0;
    for (const i of seen) {
      const p = projectBasis(Bs, folds.X.subarray(3 * i, 3 * i + 3))!;
      const x = Math.min(L.w - 1, Math.max(0, Math.floor(p[0])));
      const y = Math.min(L.h - 1, Math.max(0, Math.floor(p[1])));
      const d = L.dEdge[y * L.w + x] / L.s;
      if (d <= 2) ok++;
      s += Math.min(8, d);
    }
    edgeAgree = seen.length ? ok / seen.length : 0;
    edgeMeanPx = seen.length ? s / seen.length : 0;
  }
  const pr = pairs.map((q) => {
    const p = projectBasis(B, q.X);
    return p ? Math.hypot(p[0] - q.p[0], p[1] - q.p[1]) : Infinity;
  });
  void mesh;
  void pic;
  return {
    medianPx: median(all),
    worstPx: all.length ? Math.max(...all) : 0,
    edgeAgree,
    edgeMeanPx,
    pairMedianPx: median(pr.filter(Number.isFinite)),
    gaps,
    render: R,
  };
}

// ---------------------------------------------------------------- the view words

/** A rough view by words (model sides) or a vector: the unit direction from the model to the camera. */
export function viewWords(from: string | V3): V3 {
  if (Array.isArray(from)) {
    if (
      from.length !== 3 ||
      !from.every(Number.isFinite) ||
      Math.hypot(...from) === 0
    )
      throw new DepthRefusal(
        'from: give view words ("upper left front") or [x, y, z], not all 0',
      );
    return unit(from);
  }
  const table: Record<string, [number, number]> = {
    upper: [1, 1],
    top: [1, 1],
    above: [1, 1],
    high: [1, 1],
    lower: [1, -1],
    bottom: [1, -1],
    below: [1, -1],
    low: [1, -1],
    front: [2, 1],
    back: [2, -1],
    behind: [2, -1],
    left: [0, 1],
    right: [0, -1],
  };
  const v: V3 = [0, 0, 0];
  const words = from
    .toLowerCase()
    .split(/[\s_,-]+/)
    .filter((w) => w && w !== "from" && w !== "the");
  for (const w of words) {
    const e = table[w];
    if (!e)
      throw new DepthRefusal(
        `from: unknown view word "${w}". Use upper, lower, left, right, front, back (model sides: left +x, upper +y, front +z), e.g. "upper left front", or [x, y, z]`,
      );
    v[e[0]] = e[1];
  }
  if (!words.length || Math.hypot(...v) === 0)
    throw new DepthRefusal(
      'from: say which sides the camera sees, e.g. "upper left front"',
    );
  return unit(v);
}

// ---------------------------------------------------------------- the call

/** The camera of a look picture from a finished model. */
export function cameraFromLook(
  mesh: RegionMesh,
  picture: LookPicture,
  o: LookCameraOptions = {},
): LookCameraFit {
  const t0 = performance.now();
  const stages: Record<string, number> = {};
  let tl = t0;
  const lap = (k: string) => {
    const t = performance.now();
    stages[k] = Math.round(t - tl);
    tl = t;
  };
  EVALS = 0;
  const pic = readPic(picture);
  const { W, H } = pic;
  const diag = Math.hypot(W, H);
  const fm: FitMesh = { positions: mesh.positions, indices: mesh.triangles };
  const { centre: C, size } = meshCentre(fm);
  const names = mesh.regions.map((r) => r.name);
  const [fmin, fmax] = o.fov ?? [8, 90];

  // ---- pairs to model points
  const pairs = (o.pairs ?? []).map((q, k) => {
    const name = q.name ?? `pair ${k + 1}`;
    let X: V3;
    if (Array.isArray(q.model)) X = [...q.model] as V3;
    else {
      const want = q.model.name;
      let tris = trianglesNamed(mesh.region, names, want);
      if (!tris.length) {
        const ids = new Set<number>();
        names.forEach((n, i) => {
          if (bodyOfRegion(n) === want) ids.add(i);
        });
        tris = [];
        for (let t = 0; t < mesh.region.length; t++)
          if (ids.has(mesh.region[t])) tris.push(t);
      }
      if (!tris.length) {
        const bodies = [...new Set(names.map(bodyOfRegion))];
        throw new DepthRefusal(
          `pairs[${k}] ("${name}"): no body, region or face "${want}"; bodies: ${bodies.slice(0, 30).join(", ")}`,
        );
      }
      const lo: V3 = [Infinity, Infinity, Infinity];
      const hi: V3 = [-Infinity, -Infinity, -Infinity];
      for (const t of tris)
        for (let c = 0; c < 3; c++) {
          const v = mesh.triangles[3 * t + c];
          for (let a = 0; a < 3; a++) {
            lo[a] = Math.min(lo[a], mesh.positions[3 * v + a]);
            hi[a] = Math.max(hi[a], mesh.positions[3 * v + a]);
          }
        }
      const at = q.model.at ?? [0.5, 0.5, 0.5];
      X = [0, 1, 2].map((a) => lo[a] + at[a] * (hi[a] - lo[a])) as V3;
    }
    return { name, X, p: [q.picture[0], q.picture[1]] as V2 };
  });

  // the subject's plane (its thinnest direction), for the mirror camera
  const nrmThin = (() => {
    const P = mesh.positions;
    const n = P.length / 3;
    const S = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const step = Math.max(1, Math.floor(n / 20000));
    let k = 0;
    for (let i = 0; i < n; i += step) {
      const d = [P[3 * i] - C[0], P[3 * i + 1] - C[1], P[3 * i + 2] - C[2]];
      for (let a = 0; a < 3; a++)
        for (let b = 0; b < 3; b++) S[3 * a + b] += d[a] * d[b];
      k++;
    }
    // smallest eigenvector by inverse power iteration on S + eps
    let v: V3 = [0.3, 0.5, 0.8];
    const M = S.map((x) => x / k);
    for (let it = 0; it < 60; it++) {
      // solve M y = v (Cramer's rule)
      const a = M;
      const det =
        a[0] * (a[4] * a[8] - a[5] * a[7]) -
        a[1] * (a[3] * a[8] - a[5] * a[6]) +
        a[2] * (a[3] * a[7] - a[4] * a[6]);
      if (Math.abs(det) < 1e-30) break;
      const y: V3 = [
        (v[0] * (a[4] * a[8] - a[5] * a[7]) -
          a[1] * (v[1] * a[8] - a[5] * v[2]) +
          a[2] * (v[1] * a[7] - a[4] * v[2])) /
          det,
        (a[0] * (v[1] * a[8] - a[5] * v[2]) -
          v[0] * (a[3] * a[8] - a[5] * a[6]) +
          a[2] * (a[3] * v[2] - v[1] * a[6])) /
          det,
        (a[0] * (a[4] * v[2] - v[1] * a[7]) -
          a[1] * (a[3] * v[2] - v[1] * a[6]) +
          v[0] * (a[3] * a[7] - a[4] * a[6])) /
          det,
      ];
      v = unit(y);
    }
    return v;
  })();

  // ---- the start
  const lines: string[] = [];
  let start: Basis;
  let startHow: string;
  // how far the start may be off, px (the mask's margin follows it)
  let startErr = 0.015 * diag;
  if (pairs.length >= 4) {
    const pc = solvePointCamera(
      pairs.map((q) => ({ name: q.name, model: q.X, picture: q.p })),
      W,
      H,
      { fov: [fmin, fmax] },
    );
    start = pc.basis;
    startErr = pc.rmsPx;
    startHow = `${pairs.length} point pairs (rms ${r1(pc.rmsPx)} px)`;
  } else if (pairs.length) {
    throw new DepthRefusal(
      `${pairs.length} pair(s): give 4 at least (model point by name and place, picture point), or no pairs and a rough view "from"`,
    );
  } else if (o.from !== undefined) {
    const dir = viewWords(o.from);
    const az = Math.atan2(dir[0], dir[2]) / D2R;
    const el = Math.asin(Math.max(-1, Math.min(1, dir[1]))) / D2R;
    // a first mask for the silhouette search: given, or the colour mask of the rough box (or the
    // picture's border as the backdrop)
    const m0 = o.mask
      ? Uint8Array.from(o.mask, (v) => (v >= 128 ? 255 : 0))
      : boxMask(pic, o.box);
    const fit = fitCameraToMask(
      fm,
      { width: W, height: H, a: m0 },
      {
        from: { az, el },
        within: o.within ?? 40,
        fov: [fmin, fmax],
        finest: 384,
      },
    );
    // the silhouette fit's camera has its picture centre shifted; the refinement keeps the centre,
    // so the start is the same view with the model centre moved by the shift
    const Bs = camBasis(fit.params, C, W, H);
    start = Bs;
    startHow = `the stated view "${Array.isArray(o.from) ? o.from.join(", ") : o.from}" and the silhouette search (camera.ts)`;
  } else
    throw new DepthRefusal(
      'give "pairs" (4 at least: {model: {name, at?} or [x, y, z], picture: [x, y]}) or a rough view "from" ("upper left front")',
    );
  // keep the picture centre: start from the same view with the centre at the middle and the model
  // centre's place kept by the tilt
  const fixCentre = (B: Basis): Basis => {
    const c = projectBasis(B, C);
    const B1: Basis = { ...B, cx: W / 2, cy: H / 2 };
    if (!c) return B1;
    const c1 = projectBasis(B1, C)!;
    return camOf(B1, C, [0, 0, 0, 0, 0, c[0] - c1[0], c[1] - c1[1]]);
  };
  start = fixCentre(start);
  lap("start");

  // ---- the mask
  let mask: Uint8Array;
  let maskMethod: string;
  const margin = Math.round(Math.max(6, Math.min(0.03 * diag, 1.5 * startErr)));
  const colourMask = (B: Basis, m: number, prior = false) => {
    const s0 = new Uint8Array(W * H);
    cover(fm, B, W, H, s0);
    const inside = grow(s0, W, H, -m);
    const outside = grow(s0, W, H, 2 * m);
    const notOut = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) notOut[i] = outside[i] ? 0 : 1;
    let ins = 0;
    for (const v of inside) ins += v;
    return subjectMask(
      pic,
      ins > 50 ? inside : s0,
      notOut,
      outside,
      prior ? grow(s0, W, H, -3) : undefined,
    );
  };
  if (o.mask) {
    if (o.mask.length !== W * H)
      throw new DepthRefusal(
        `mask: ${o.mask.length} bytes for a picture of ${W} x ${H}; give one byte per picture pixel`,
      );
    mask = Uint8Array.from(o.mask, (v) => (v >= 128 ? 1 : 0));
    maskMethod = "the mask given";
  } else {
    mask = colourMask(start, margin);
    maskMethod = `colours (hue over brightness, so a shadow on the backdrop stays backdrop): the backdrop's 8 colours (k-means) from outside the model's start outline grown by ${2 * margin} px against the subject's 8 from inside it shrunk by ${margin} px; each pixel to the nearer, specks out, closed by 3 px, holes under 0.4 % of the subject filled, parts touching the start kept; learnt again from the refined outline, then also holes lying inside the refined render filled (subject parts the backdrop's colours share)`;
  }
  lap("mask");

  // ---- levels and refinement
  const longest = Math.max(W, H);
  const finest = Math.min(longest, o.finest ?? 1024);
  const useEdges = o.edges !== false;
  const folds = useEdges ? foldSamples(mesh, size / 400) : null;
  const sizes = [256, 512, finest].filter(
    (s, i, a) => s <= finest && (i === 0 || s > a[i - 1]),
  );
  const build = (m: Uint8Array) =>
    sizes.map((s, i) =>
      makeLevel(pic, m, s / longest, useEdges && i === sizes.length - 1),
    );
  let levels = build(mask);
  const proxyOf = (L: Level, k: number) => {
    // vertex clusters of about k level px (the subject spans about 1.5 x the root of its area)
    const cell = (k * size) / Math.max(1, Math.sqrt(L.area) * 1.5);
    const m = clusterMesh(fm, cell);
    return m.indices.length < 0.8 * fm.indices.length ? m : fm;
  };
  const proxies = levels.map((L, i) =>
    i === levels.length - 1 ? fm : proxyOf(L, 1),
  );
  lap("levels");

  // ---- parts left out of the fit
  const regionBody = names.map(bodyOfRegion);
  const ignoreSet = new Set(o.ignore ?? []);
  const ignoredRegion = names.map(
    (n, i) =>
      ignoreSet.has(regionBody[i]) ||
      ignoreSet.has(n) ||
      [...ignoreSet].some((g) => n.startsWith(`${g}:`)),
  );
  for (const g of ignoreSet)
    if (
      !names.some(
        (n, i) =>
          ignoredRegion[i] &&
          (regionBody[i] === g || n === g || n.startsWith(`${g}:`)),
      )
    )
      throw new DepthRefusal(
        `ignore: no body or region "${g}"; bodies: ${[...new Set(regionBody)].slice(0, 30).join(", ")}`,
      );
  const ignoredTri = new Uint8Array(mesh.region.length);
  let nIgnored = 0;
  for (let t = 0; t < mesh.region.length; t++)
    if (ignoredRegion[mesh.region[t]]) {
      ignoredTri[t] = 1;
      nIgnored++;
    }
  const ignoredMesh: FitMesh | null = nIgnored
    ? (() => {
        const idx: number[] = [];
        for (let t = 0; t < mesh.region.length; t++)
          if (ignoredTri[t])
            idx.push(
              mesh.triangles[3 * t],
              mesh.triangles[3 * t + 1],
              mesh.triangles[3 * t + 2],
            );
        return { positions: mesh.positions, indices: Uint32Array.from(idx) };
      })()
    : null;
  const skipFold: Uint8Array | null =
    nIgnored && folds
      ? Uint8Array.from({ length: folds.n }, (_, i) =>
          ignoredTri[folds.T[2 * i]] || ignoredTri[folds.T[2 * i + 1]] ? 1 : 0,
        )
      : null;
  // the zone: where the left-out parts render, grown by 6 % of the subject's size (where the
  // picture shows them, posed otherwise, is within that)
  const zoneAt = (L: Level, B: Basis): Uint8Array | null => {
    if (!ignoredMesh) return null;
    const z = new Uint8Array(L.w * L.h);
    cover(ignoredMesh, scaled(B, L.s), L.w, L.h, z);
    return grow(z, L.w, L.h, Math.max(4, Math.round(0.06 * Math.sqrt(L.area))));
  };

  const refine = (B0: Basis, round: number): Basis => {
    let B = B0;
    levels.forEach((L, li) => {
      // the first round up to the middle size, the second from the middle size up
      if (
        levels.length > 2 &&
        (round === 0 ? li === levels.length - 1 : li === 0)
      )
        return;
      const last = li === levels.length - 1;
      const S: Scorer = {
        L,
        mesh: proxies[li],
        buf: new Uint8Array(L.w * L.h),
        box: [0, 0, -1, -1],
        seen: null,
        folds,
        pairs,
        pairW: round === 0 ? (li === 0 ? 1 : 0.3) : 0.03,
        edgeW: last && useEdges ? EDGE_WEIGHT : 0,
        diag,
        cutPx: round === 0 ? 30 : 10,
        zone: zoneAt(L, B),
        skipFold,
      };
      if (S.edgeW && folds) {
        const Bs = scaled(B, L.s);
        S.seen = seenFolds(folds, Bs, triRender(fm, Bs, L.w, L.h), L.w, L.h);
      }
      const k = 1 / Math.max(1, li + round);
      const steps = [
        3 * k,
        3 * k,
        2 * k,
        0.04 * k,
        0.04 * k,
        (6 * k) / L.s,
        (6 * k) / L.s,
      ];
      const f = (v: number[]) => {
        const Bv = camOf(B, C, v);
        if (!fovOk(Bv)) return 1e9;
        return totalCost(S, Bv);
      };
      const v = nelderMead(f, [0, 0, 0, 0, 0, 0, 0], steps, last ? 140 : 120);
      let Bn = camOf(B, C, v);
      let cost = totalCost(S, Bn);
      // restarts from the answer (Nelder-Mead stalls on a shrunk simplex), the seen folds taken
      // again at each, until a restart gains under 0.5 %
      for (let rs = 0; rs < (last ? 3 : 1); rs++) {
        if (S.edgeW && folds) {
          const Bs = scaled(Bn, L.s);
          S.seen = seenFolds(folds, Bs, triRender(fm, Bs, L.w, L.h), L.w, L.h);
          cost = totalCost(S, Bn);
        }
        const from = Bn;
        const v2 = nelderMead(
          (x) => {
            const Bv = camOf(from, C, x);
            return fovOk(Bv) ? totalCost(S, Bv) : 1e9;
          },
          [0, 0, 0, 0, 0, 0, 0],
          steps.map((s) => s / (2 + rs)),
          last ? 90 : 70,
        );
        const B2 = camOf(from, C, v2);
        const c2 = totalCost(S, B2);
        const gain = cost - c2;
        if (c2 < cost) {
          Bn = B2;
          cost = c2;
        }
        if (gain < 0.005 * cost) break;
      }
      B = Bn;
    });
    return B;
  };
  const fovOk = (B: Basis) => {
    const fov = (2 * Math.atan(H / 2 / B.F)) / D2R;
    return fov >= fmin - 1e-6 && fov <= fmax + 1e-6;
  };

  // the mirror start: the pairs' own fit from the flipped camera (a short pairs-only search)
  const pairsOnly = (B0: Basis): Basis => {
    if (!pairs.length) return B0;
    const S: Scorer = {
      L: levels[0],
      mesh: proxies[0],
      buf: new Uint8Array(1),
      box: [0, 0, -1, -1],
      seen: null,
      folds: null,
      pairs,
      pairW: 1,
      edgeW: 0,
      diag,
      cutPx: 30,
    };
    const v = nelderMead(
      (x) => {
        const Bv = camOf(B0, C, x);
        return fovOk(Bv) ? pairsCost(S, Bv) : 1e9;
      },
      [0, 0, 0, 0, 0, 0, 0],
      [5, 5, 3, 0.05, 0.05, 10, 10],
      400,
    );
    return camOf(B0, C, v);
  };
  const mStart = pairsOnly(mirrorOf(start, C, nrmThin));
  lap("mirror start");
  const finalL = () => levels[levels.length - 1];
  const measure = (B: Basis) =>
    measureAt(
      mesh,
      fm,
      pic,
      finalL(),
      B,
      folds,
      pairs,
      zoneAt(finalL(), B),
      skipFold,
    );
  const errOf = (e: CameraErrors) => e.medianPx + 0.5 * e.edgeMeanPx;
  // a wider look round each start at the smallest size: turns of up to 12 degrees each way and
  // three focal lengths, each put on the mask by its centre and size, the best kept (a start from
  // pairs read by eye can sit in the wrong valley)
  const widen = (B0: Basis): Basis => {
    const L = levels[0];
    const S: Scorer = {
      L,
      mesh: proxies[0],
      buf: new Uint8Array(L.w * L.h),
      box: [0, 0, -1, -1],
      seen: null,
      folds: null,
      pairs,
      pairW: 0.3,
      edgeW: 0,
      diag,
      cutPx: 30,
      zone: zoneAt(L, B0),
    };
    // the mask's centre and area at this size
    let mx = 0;
    let my = 0;
    for (let i = 0; i < L.w * L.h; i++)
      if (L.mask[i]) {
        mx += i % L.w;
        my += Math.floor(i / L.w);
      }
    mx /= Math.max(1, L.area);
    my /= Math.max(1, L.area);
    const put1 = (base: Basis, v: number[]): number[] => {
      const x = v.slice();
      for (let it = 0; it < 3; it++) {
        const Bv = camOf(base, C, x);
        cover(S.mesh, scaled(Bv, L.s), L.w, L.h, S.buf, S.box);
        let n = 0;
        let sx = 0;
        let sy = 0;
        for (let i = 0; i < L.w * L.h; i++)
          if (S.buf[i]) {
            n++;
            sx += i % L.w;
            sy += Math.floor(i / L.w);
          }
        if (!n) break;
        x[5] += (mx - sx / n) / L.s;
        x[6] += (my - sy / n) / L.s;
        x[4] += 0.5 * Math.log(L.area / n);
      }
      return x;
    };
    const put = (v: number[]) => put1(B0, v);
    const v0 = put([0, 0, 0, 0, 0, 0, 0]);
    let best = { v: v0, c: totalCost(S, camOf(B0, C, v0)) };
    let bestB = camOf(B0, C, v0);
    // the whole range first: roll all the way round, tilt and turn up to 60 degrees each way, in
    // 20 degree steps (a rough view can be wrong by that much, a picture can be turned any way);
    // the best four starts are then looked round closely
    const coarse: { v: number[]; c: number }[] = [best];
    const turns = [-60, -40, -20, 0, 20, 40, 60].filter(
      (x) => Math.abs(x) <= sweepWithin,
    );
    for (const a of turns)
      for (const e of turns)
        for (let r = -160; r <= 180; r += 20) {
          if (!a && !e && !r) continue;
          const v = put([a, e, r, 0, 0, 0, 0]);
          const Bv = camOf(B0, C, v);
          if (!fovOk(Bv)) continue;
          coarse.push({ v, c: totalCost(S, Bv) });
        }
    coarse.sort((x, y) => x.c - y.c);
    sweepTried += coarse.length;
    // the start's own surroundings first; a start from the sweep replaces it only when clearly
    // better (10 %), so a good start keeps its perspective
    const local = (B1: Basis) => {
      let lb = { c: Infinity, B: B1 };
      for (const a of [-12, -6, 0, 6, 12])
        for (const e of [-12, -6, 0, 6, 12])
          for (const r of [-12, 0, 12])
            for (const p of [-0.3, 0, 0.3]) {
              const v = put1(B1, [a, e, r, p, -p, 0, 0]);
              const Bv = camOf(B1, C, v);
              if (!fovOk(Bv)) continue;
              const c = totalCost(S, Bv);
              if (c < lb.c) lb = { c, B: Bv };
            }
      return lb;
    };
    const own = local(B0);
    if (own.c < best.c) {
      best = { v: best.v, c: own.c };
      bestB = own.B;
    }
    for (const st of coarse.slice(0, 4)) {
      if (st.v === v0) continue;
      const lb = local(camOf(B0, C, st.v));
      if (lb.c < 0.9 * best.c) {
        best = { v: st.v, c: lb.c };
        bestB = lb.B;
        sweepWon = true;
      }
    }
    return bestB;
  };
  let sweepWon = false;
  let sweepTried = 0;
  // pairs fix the view to tens of degrees; a stated view to `within`
  const sweepWithin = pairs.length ? 60 : (o.within ?? 40);
  const startW = widen(start);
  const mStartW = widen(mStart);
  lap("wide start");
  let A = refine(startW, 0);
  let Bm = refine(mStartW, 0);
  lap("refine");
  // the mask again from the better of the two (unless given), then once more
  const eA0 = measure(A);
  const eB0 = measure(Bm);
  if (!o.mask) {
    const best = errOf(eA0) <= errOf(eB0) ? A : Bm;
    mask = colourMask(
      best,
      Math.max(4, Math.round(2 * Math.min(eA0.medianPx, eB0.medianPx) + 3)),
      true,
    );
    levels = build(mask);
    lap("mask again");
  }
  A = refine(A, 1);
  Bm = refine(Bm, 1);
  lap("refine again");
  const eA = measure(A);
  const eB = measure(Bm);
  const apartDeg = viewApart(A, Bm, C);
  const distinct = apartDeg > 2;
  const keepMirror = distinct && errOf(eB) < errOf(eA);
  const B = keepMirror ? Bm : A;
  const E = keepMirror ? eB : eA;
  lap("measure");

  // ---- pairs
  const pr = pairs.map((q) => {
    const p = projectBasis(B, q.X);
    return {
      name: q.name,
      px: p ? Math.hypot(p[0] - q.p[0], p[1] - q.p[1]) : Infinity,
    };
  });
  const prMed = median(pr.map((x) => x.px).filter(Number.isFinite));
  const lim = Math.max(3 * prMed, 0.025 * diag);
  const pairOut = pr.map((x) => ({
    name: x.name,
    px: r1(x.px),
    agrees: x.px <= lim,
  }));
  const pairsAgree = pairOut.filter((x) => x.agrees).length;

  // ---- shape: gap places that stay while the rest fits
  const L = finalL();
  const shape: LookCameraFit["shape"] = [];
  const bigGap = Math.max(6, 4 * E.medianPx);
  const cellPx = Math.max(8, (0.04 * Math.sqrt(L.area)) / L.s);
  type Cl = {
    n: number;
    sx: number;
    sy: number;
    max: number;
    kind: string;
    bodies: Map<string, number>;
    at: number;
  };
  const cells = new Map<string, Cl>();
  for (const g of E.gaps) {
    if (g.d < bigGap) continue;
    const x = (g.i % L.w) / L.s;
    const y = Math.floor(g.i / L.w) / L.s;
    const key = `${g.kind[0]}${Math.floor(x / cellPx)},${Math.floor(y / cellPx)}`;
    let c = cells.get(key);
    if (!c) {
      c = {
        n: 0,
        sx: 0,
        sy: 0,
        max: 0,
        kind: g.kind,
        bodies: new Map(),
        at: g.i,
      };
      cells.set(key, c);
    }
    c.n++;
    c.sx += x;
    c.sy += y;
    if (g.d > c.max) {
      c.max = g.d;
      c.at = g.i;
    }
    // the body there: the model pixel at or nearest the gap pixel
    const t = nearestTri(E.render.tri, L.w, L.h, g.i, Math.ceil(40 * L.s));
    if (t >= 0) {
      const b = regionBody[mesh.region[t]];
      c.bodies.set(b, (c.bodies.get(b) ?? 0) + 1);
    }
  }
  const cl = [...cells.values()]
    .filter((c) => c.n >= 3)
    .sort((a, b) => b.max * b.n - a.max * a.n);
  // the depth at a place for mm: the camera's distance to the model centre
  const depth = dot(sub(C, B.P), B.f);
  for (const c of cl.slice(0, 6)) {
    const body =
      [...c.bodies.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "?";
    shape.push({
      body,
      at: [Math.round(c.sx / c.n), Math.round(c.sy / c.n)],
      px: r1(c.max),
      mm: r1((c.max * depth * 1000) / B.F),
      kind: c.kind,
    });
  }

  // ---- per part: the shift that brings each body's outline onto the picture's edges
  const parts = partShifts(
    L,
    E.render,
    mesh,
    regionBody,
    ignoredRegion,
    (b) => {
      // the body's depth for mm: its render's mean 1 / depth
      let s = 0;
      let n = 0;
      for (let i = 0; i < E.render.tri.length; i++) {
        const t = E.render.tri[i];
        if (t >= 0 && regionBody[mesh.region[t]] === b) {
          s += E.render.iz[i];
          n++;
        }
      }
      return n ? n / s : depth;
    },
    B.F,
  );
  lap("parts");

  // ---- reply
  const fov = (2 * Math.atan(H / 2 / B.F)) / D2R;
  const dir = unit(sub(B.P, C));
  const az = Math.atan2(dir[0], dir[2]) / D2R;
  const el = Math.asin(Math.max(-1, Math.min(1, dir[1]))) / D2R;
  // roll: the picture's up against the model's +y seen across the view
  const upProj = unit(sub([0, 1, 0], scale3(B.f, B.f[1])));
  const roll = Math.atan2(dot(cross(upProj, B.u), B.f), dot(upProj, B.u)) / D2R;
  const fmt = (e: CameraErrors) =>
    `outline median ${r1(e.medianPx)} px, worst ${r1(e.worstPx)} px; edges ${Math.round(e.edgeAgree * 100)} % within 2 px (mean ${r1(e.edgeMeanPx)} px)${pairs.length ? `; pairs median ${r1(e.pairMedianPx)} px` : ""}`;
  lines.push(
    `camera of the look picture: fov ${r1(fov)} deg (focal ${Math.round(B.F)} px), from az ${r1(az)} el ${r1(el)} roll ${r1(roll)} deg at ${Math.round(dot(sub(B.P, C), sub(B.P, C)) ** 0.5 * 1000) / 1000} m from the model centre; ${fmt(E)}`,
  );
  if (pairs.length)
    lines.push(
      `pairs: ${pairsAgree} of ${pairs.length} agree (within ${r1(lim)} px): ${pairOut.map((x) => `${x.name} ${x.px} px${x.agrees ? "" : " OFF"}`).join(", ")}`,
    );
  lines.push(
    `mirror cameras (both refined; ${distinct ? `${r1(apartDeg)} deg apart, kept the ${keepMirror ? "mirror" : "start"} one` : `they met, ${r1(apartDeg)} deg apart: the outline and edges fix the camera`}). start: ${fmt(eA)}; mirror: ${fmt(eB)}`,
  );
  lines.push(`subject mask: ${maskMethod}`);
  if (E.medianPx > 4)
    lines.push(
      `NOT settled: the outline median gap is ${r1(E.medianPx)} px (over 4). Check the mask (pass "mask" or a "box"), add pairs, or the model differs from the picture over much of its outline.${shape.length ? ` Largest gaps (camera or shape): ${shape.map((g) => `${g.body} at (${g.at[0]}, ${g.at[1]}): ${g.kind} by ${g.px} px (${g.mm} mm)`).join("; ")}` : ""}`,
    );
  else if (shape.length) {
    // a body with gaps on both sides reads as an offset (camera or placement), not a form; weak
    // inner edges mean the camera itself is not proven
    const kinds = new Map<string, Set<string>>();
    for (const s of shape) {
      if (!kinds.has(s.body)) kinds.set(s.body, new Set());
      kinds.get(s.body)!.add(s.kind[0]);
    }
    const shifted = [...kinds.entries()]
      .filter(([, k]) => k.size > 1)
      .map(([b]) => b);
    const doubt: string[] = [];
    if (shifted.length)
      doubt.push(
        `${shifted.join(", ")} ${shifted.length > 1 ? "have" : "has"} gaps on both sides, which reads as an offset (camera or placement), not a form`,
      );
    if (E.edgeAgree < 0.5)
      doubt.push(
        `inner edges agree only ${Math.round(E.edgeAgree * 100)} %, so the camera may still be off there`,
      );
    lines.push(
      `${doubt.length ? `outline gaps that stay (shape, or camera: ${doubt.join("; ")}). Compare the over tile before changing the model` : "the model's shape differs from the picture (the camera fits the rest; fix the model, not the camera)"}: ${shape
        .map(
          (s) =>
            `${s.body} at (${s.at[0]}, ${s.at[1]}): ${s.kind} by ${s.px} px (${s.mm} mm)`,
        )
        .join("; ")}`,
    );
  } else
    lines.push(
      `shape: no place where the outline stays over ${r1(bigGap)} px apart`,
    );
  const out = parts.filter((p) => p.standsOut && !p.ignored);
  const fmtPart = (p: PartShift) =>
    `${p.body} (${p.shift[0]}, ${p.shift[1]}) px = ${p.px} px, ${p.mm} mm (edge gap ${p.before} -> ${p.after} px)`;
  lines.push(
    `parts: the shift that brings each body's outline onto the picture's edges, largest first: ${parts
      .slice(0, 8)
      .map((p) => `${fmtPart(p)}${p.ignored ? " [left out]" : ""}`)
      .join(
        "; ",
      )}${out.length ? `. STANDS OUT (posed or shaped otherwise than the model, or the camera fits the others): ${out.map((p) => p.body).join(", ")}; check it on the over tile, then fit again with ignore: [${out.map((p) => `"${p.body}"`).join(", ")}]` : ". No part stands out from the others"}`,
  );
  if (ignoreSet.size)
    lines.push(
      `left out of the fit: ${[...ignoreSet].join(", ")} (their outline, a band of ${Math.max(4, Math.round((0.06 * Math.sqrt(L.area)) / L.s))} px round it, and their folds); the errors above are over the rest`,
    );
  lines.push(
    `started from ${startHow}; searched ${sweepTried} views over the whole roll and ${sweepWithin} degrees of tilt and turn (${sweepWon ? "a view from that search fitted clearly better and was taken" : "the start's own view kept"}), then refined; ${Math.round(performance.now() - t0) / 1000} s, ${EVALS} scores`,
  );

  // the look service's form
  const far = Math.max(4 * dot(sub(C, B.P), B.f), size * 4);
  const look = (() => {
    const t = Math.tan((fov * D2R) / 2);
    const near = Math.max(far / 20000, 1e-4);
    const sx = B.cx - W / 2;
    const sy = B.cy - H / 2;
    return {
      fov,
      position: [...B.P] as V3,
      target: add(B.P, scale3(B.f, dot(sub(C, B.P), B.f))),
      matrix: [
        B.r[0],
        B.r[1],
        B.r[2],
        0,
        B.u[0],
        B.u[1],
        B.u[2],
        0,
        -B.f[0],
        -B.f[1],
        -B.f[2],
        0,
        B.P[0],
        B.P[1],
        B.P[2],
        1,
      ],
      projection: [
        1 / (t * (W / H)),
        0,
        0,
        0,
        0,
        1 / t,
        0,
        0,
        (-2 * sx) / W,
        (2 * sy) / H,
        -(far + near) / (far - near),
        -1,
        0,
        0,
        (-2 * far * near) / (far - near),
        0,
      ],
      aspect: W / H,
      size_px: [W, H] as V2,
    };
  })();
  const full = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) full[i] = mask[i] ? 255 : 0;
  return {
    basis: B,
    fov,
    focalPx: B.F,
    pose: { position: [...B.P] as V3, forward: [...B.f] as V3, az, el, roll },
    errors: strip(E),
    pairs: pairOut,
    pairsAgree,
    mirror: {
      kept: keepMirror ? "mirror" : "start",
      start: strip(eA),
      mirror: strip(eB),
      apartDeg,
    },
    shape,
    parts,
    ignored: [...ignoreSet],
    mask: full,
    maskMethod,
    look,
    ms: Math.round(performance.now() - t0),
    stages,
    lines,
    text: lines.join("\n"),
  };
}

/**
 * The errors of a given camera on a look picture (outline both ways, inner edges, by the measures
 * cameraFromLook reports), with a subject mask (one byte per picture pixel, 128 and over inside).
 * For checking a camera from elsewhere, or a hidden one in a proof.
 */
export function measureLookCamera(
  mesh: RegionMesh,
  picture: LookPicture,
  basis: Basis,
  mask: Uint8Array,
  finest = 1024,
): CameraErrors & { folds: number; seen: number } {
  const pic = readPic(picture);
  const fm: FitMesh = { positions: mesh.positions, indices: mesh.triangles };
  const { size } = meshCentre(fm);
  const m = Uint8Array.from(mask, (v) => (v >= 128 ? 1 : 0));
  const L = makeLevel(
    pic,
    m,
    Math.min(1, finest / Math.max(pic.W, pic.H)),
    true,
  );
  const folds = foldSamples(mesh, size / 400);
  const e = measureAt(mesh, fm, pic, L, basis, folds, []);
  const Bs = scaled(basis, L.s);
  const seen = seenFolds(folds, Bs, triRender(fm, Bs, L.w, L.h), L.w, L.h);
  return { ...strip(e), folds: folds.n, seen: seen.length };
}

/**
 * Per body: its visible outline (render pixels of the body with a neighbour of another body or none)
 * moved by a picture shift onto the picture's edges (its colour edges and the subject outline); the
 * shift with the least mean distance (cut at 10 px), searched in 3 px steps over 6 % of the
 * subject's size, then 1 px. A body whose shift is far from the others' is posed or shaped
 * otherwise than the model, or the camera fits the others.
 */
function partShifts(
  L: Level,
  R: { tri: Int32Array; iz: Float64Array },
  mesh: RegionMesh,
  regionBody: string[],
  ignoredRegion: boolean[],
  depthOf: (body: string) => number,
  F: number,
): PartShift[] {
  const { w, h } = L;
  const D = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    D[i] = Math.min(L.dMask[i], L.dEdge ? L.dEdge[i] : Infinity);
  const bodyAt = (i: number) =>
    R.tri[i] < 0 ? -1 : (mesh.region[R.tri[i]] as number);
  const border = new Map<string, number[]>();
  const ign = new Map<string, boolean>();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const g = bodyAt(i);
      if (g < 0) continue;
      const b = regionBody[g];
      let edge = false;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        const gj = bodyAt(j);
        if (gj < 0 || regionBody[gj] !== b) {
          edge = true;
          break;
        }
      }
      if (!edge) continue;
      if (!border.has(b)) border.set(b, []);
      border.get(b)!.push(i);
      if (ignoredRegion[g]) ign.set(b, true);
    }
  const cut = 10 * L.s;
  const reach = Math.max(6, Math.round(0.06 * Math.sqrt(L.area)));
  const out: PartShift[] = [];
  for (const [b, px] of border) {
    if (px.length < 30) continue;
    const cost = (dx: number, dy: number) => {
      let s = 0;
      for (const i of px) {
        const x = (i % w) + dx;
        const y = Math.floor(i / w) + dy;
        s +=
          x < 0 || y < 0 || x >= w || y >= h
            ? cut
            : Math.min(cut, D[y * w + x]);
      }
      return s / px.length;
    };
    const c0 = cost(0, 0);
    let best = { dx: 0, dy: 0, c: c0 };
    for (let dy = -reach; dy <= reach; dy += 3)
      for (let dx = -reach; dx <= reach; dx += 3) {
        const c = cost(dx, dy);
        // ties keep the smaller shift
        if (c < best.c - 1e-9) best = { dx, dy, c };
      }
    const c1 = best;
    for (let dy = c1.dy - 2; dy <= c1.dy + 2; dy++)
      for (let dx = c1.dx - 2; dx <= c1.dx + 2; dx++) {
        const c = cost(dx, dy);
        if (c < best.c - 1e-9) best = { dx, dy, c };
      }
    // a shift that gains under a fifth (or a pixel) is no shift
    if (c0 - best.c < Math.max(0.2 * c0, 1 * L.s))
      best = { dx: 0, dy: 0, c: c0 };
    const sx = best.dx / L.s;
    const sy = best.dy / L.s;
    const pxLen = Math.hypot(sx, sy);
    out.push({
      body: b,
      shift: [r1(sx), r1(sy)],
      px: r1(pxLen),
      mm: r1((pxLen * depthOf(b) * 1000) / F),
      before: r1(c0 / L.s),
      after: r1(best.c / L.s),
      standsOut: false,
      ignored: ign.get(b) ?? false,
    });
  }
  // stands out: over 3 px and over twice the median shift of the parts not left out, or apart
  // from the median shift vector by that much
  const kept = out.filter((p) => !p.ignored);
  const mx = median(kept.map((p) => p.shift[0]));
  const my = median(kept.map((p) => p.shift[1]));
  const mlen = median(kept.map((p) => p.px));
  for (const p of out) {
    const off = Math.hypot(p.shift[0] - mx, p.shift[1] - my);
    p.standsOut = off > Math.max(3, 2 * mlen) && p.px > 3;
  }
  out.sort((a, b) => b.px - a.px);
  return out;
}

const strip = (e: CameraErrors): CameraErrors => ({
  medianPx: r1(e.medianPx),
  worstPx: r1(e.worstPx),
  edgeAgree: Math.round(e.edgeAgree * 1000) / 1000,
  edgeMeanPx: r1(e.edgeMeanPx),
  pairMedianPx: r1(e.pairMedianPx),
});

function nearestTri(
  tri: Int32Array,
  w: number,
  h: number,
  i: number,
  R: number,
): number {
  if (tri[i] >= 0) return tri[i];
  const x = i % w;
  const y = (i - x) / w;
  for (let r = 1; r <= R; r++)
    for (let j = -r; j <= r; j++)
      for (const [xx, yy] of [
        [x + j, y - r],
        [x + j, y + r],
        [x - r, y + j],
        [x + r, y + j],
      ])
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && tri[yy * w + xx] >= 0)
          return tri[yy * w + xx];
  return -1;
}

/** A first mask without a camera: the box's inside against its outside (or the picture's border band). */
function boxMask(pic: Pic, box?: [number, number, number, number]): Uint8Array {
  const { W, H } = pic;
  const inside = new Uint8Array(W * H);
  const outside = new Uint8Array(W * H);
  const band = new Uint8Array(W * H);
  const [x0, y0, x1, y1] = box ?? [W * 0.08, H * 0.08, W * 0.92, H * 0.92];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const inBox = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      band[i] = inBox ? 1 : 0;
      outside[i] = inBox ? 0 : 1;
      // the subject's colours from the box's middle
      inside[i] =
        Math.abs(x - cx) < (x1 - x0) * 0.15 &&
        Math.abs(y - cy) < (y1 - y0) * 0.15
          ? 1
          : 0;
    }
  const m = subjectMask(pic, inside, outside, band);
  return Uint8Array.from(m, (v) => (v ? 255 : 0));
}
