// The picture-camera comparison sheet: a model and a picture through the picture's own camera
// (a solved perspective basis, or a flat view at its scale and origin), in one call.
// Panels: the picture; the model in its colours (glass tinted, see-through); the model's seen
// silhouette, fold and seam edges over the dimmed picture, one colour per body with a legend.
// Regions (a box in picture px, or a body with a margin) give the same panels cropped, and,
// where the picture has a mask, the silhouette gap of the model against it (median, largest,
// where, in picture px and metres). An earlier build adds a panel and its numbers beside.
// Axes: metres, Y up, nose +Z, the model's left +X. Picture px: x right, y down.
import fs from "node:fs";
import path from "node:path";
import {
  decode,
  encodePng,
  renderCrop,
  type Raster,
} from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Basis } from "../ref/campairs.ts";
import { BODY_COLOURS, bodyOfRegion } from "../ref/depth.ts";
import { maskFromPolygon } from "../ref/mask.ts";
import type { MaterialSpec } from "../surface/materials.ts";
import { materialLook, materialOfRegion } from "../soft/rails-paint.ts";
import { distanceTo, viewAngles, viewBasis, type V3 } from "./project.ts";

type Pt = [number, number];

/** The picture's camera: a solved basis (or the file it is stored in), or a flat view. */
export type SheetCamera =
  | { basis: Basis }
  | { store: string }
  | {
      view: "front" | "back" | "left" | "right" | "top" | "bottom";
      /** Metres per picture pixel. */
      mpp: number;
      /** The picture pixel of the model's origin. */
      origin: Pt;
      mirrored?: boolean;
    };

/** A mask of the picture: a PNG file (white inside), polygon(s) in picture px, or bytes (W x H). */
export type SheetMask = string | Pt[] | Pt[][] | Uint8Array;

export type SheetRegion = {
  name: string;
  /** A box of the picture, px: [x, y, w, h]. */
  box?: [number, number, number, number];
  /** A body (region name prefix): the box of its triangles through the camera. */
  body?: string | string[];
  /** Around a body's box, px (default 12 % of its larger side, at least 16). */
  margin?: number;
  /** A mirrored body: which copy ("near" the camera by default, "+x", "-x", "both"). */
  side?: "near" | "+x" | "-x" | "both";
  /** The picture's mask of this region; the model's `body` triangles are measured against it. */
  mask?: SheetMask;
};

export type SheetColours = {
  faceColors: Float32Array;
  regionMaterials?: Record<string, string>;
};

export type PictureSheetSpec = {
  /** The picture file. */
  picture: string;
  camera: SheetCamera;
  /** Material definitions (preset names or numbers) for the `~material` in region names. */
  materials?: Record<string, MaterialSpec>;
  /** Or the colours themselves (one rgb 0..1 per triangle). */
  colours?: SheetColours;
  /** The picture's mask of the whole model: regions without their own mask are measured on it. */
  outline?: SheetMask;
  /**
   * Without `outline`: the outline taken from the picture itself (background from its border's
   * colour, flood-filled from the border within `tolerance`, default 24 of 255). On by default for
   * a flat view; state it for a perspective picture on a plain background; `false`: off.
   */
  background?: { tolerance?: number } | false;
  regions?: SheetRegion[];
  /** An earlier build drawn beside (three-way: picture, earlier, this) with its numbers. */
  earlier?: {
    mesh: RegionMesh;
    label?: string;
    materials?: Record<string, MaterialSpec>;
    colours?: SheetColours;
  };
  /** Folder the sheets are written to. */
  out: string;
  /** File name prefix (default "picture"). */
  name?: string;
  /** Label of this build (default "model"). */
  label?: string;
  /** Width of each panel on the beside sheet, px (default 1000). */
  width?: number;
  /** Width of each panel on a region sheet, px (default 600). */
  cropWidth?: number;
  /** Fold edges: faces meeting at more than this, degrees (default 20). */
  fold?: number;
  /** Seam edges: where the region, material or body changes (default "region"). */
  seams?: "region" | "material" | "body" | "none";
  /** Glass opacity over what is behind it (default 0.6). */
  glass?: number;
};

export type RegionGap = {
  /** Picture px. */
  median: number;
  largest: number;
  /** Metres (depth at the place through the camera, or the flat view's scale). */
  medianM: number;
  largestM: number;
  /** Picture px of the largest gap, and the model point nearest it (metres). */
  at: Pt;
  model: V3 | null;
  /** "out": the model stands outside the picture's outline there; "in": it falls short. */
  way: "out" | "in";
  /** Share of the model's area outside the picture's mask, and of the mask's outside the model. */
  modelOutside: number;
  pictureOutside: number;
  overlap: number;
};

export type SheetRegionResult = {
  name: string;
  box: [number, number, number, number];
  file: string;
  /** Against the region's mask or the outline; null without one. */
  gap: RegionGap | null;
  earlierGap?: RegionGap | null;
  measuredOn: string | null;
};

export type PictureSheetResult = {
  files: string[];
  regions: SheetRegionResult[];
  whole: { gap: RegionGap | null; earlierGap?: RegionGap | null };
  lines: string[];
};

export class SheetError extends Error {
  constructor(cause: string, retry: string) {
    super(`picture sheet: ${cause} Try: ${retry}`);
  }
}

// ---------------------------------------------------------------- cameras

/** A camera on the picture: px of a model point and its depth (metres from the camera). */
type Cam = {
  W: number;
  H: number;
  perspective: boolean;
  /** [px x, px y, depth] or null behind the camera. */
  project(x: number, y: number, z: number): [number, number, number] | null;
  /** The model point at picture px and depth. */
  unproject(px: number, py: number, d: number): V3;
  /** Direction from the camera to a model point (not unit). */
  dir(x: number, y: number, z: number): V3;
  /** Metres per picture px at a depth. */
  mpp(d: number): number;
};

function cameraOf(c: SheetCamera, W: number, H: number, mesh: RegionMesh): Cam {
  let basis: Basis | null = null;
  if ("store" in c) {
    if (!fs.existsSync(c.store))
      throw new SheetError(
        `no stored camera at ${c.store}.`,
        '{ "camera": { "basis": {...} } } or fit the camera first (craft_camera)',
      );
    basis = (JSON.parse(fs.readFileSync(c.store, "utf8")) as { basis: Basis })
      .basis;
  } else if ("basis" in c) basis = c.basis;
  if (basis) {
    const B = basis;
    return {
      W,
      H,
      perspective: true,
      project(x, y, z) {
        const vx = x - B.P[0];
        const vy = y - B.P[1];
        const vz = z - B.P[2];
        const d = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
        if (d <= 1e-6) return null;
        return [
          B.cx + (B.F * (vx * B.r[0] + vy * B.r[1] + vz * B.r[2])) / d,
          B.cy - (B.F * (vx * B.u[0] + vy * B.u[1] + vz * B.u[2])) / d,
          d,
        ];
      },
      unproject(px, py, d) {
        const a = ((px - B.cx) * d) / B.F;
        const b = ((B.cy - py) * d) / B.F;
        return [0, 1, 2].map(
          (k) => B.P[k]! + B.f[k]! * d + B.r[k]! * a + B.u[k]! * b,
        ) as V3;
      },
      dir: (x, y, z) => [x - B.P[0], y - B.P[1], z - B.P[2]],
      mpp: (d) => d / B.F,
    };
  }
  const f = c as Extract<SheetCamera, { view: string }>;
  const ang = viewAngles(f.view);
  if (!ang || !(f.mpp > 0) || !Array.isArray(f.origin))
    throw new SheetError(
      `a flat camera needs view (front, back, left, right, top, bottom), mpp and origin; got ${JSON.stringify(f)}.`,
      '{ "view": "front", "mpp": 0.01, "origin": [512, 400] }',
    );
  const vb = viewBasis(ang[0], ang[1]);
  const a = (ang[0] * Math.PI) / 180;
  const e = (ang[1] * Math.PI) / 180;
  const toCam: V3 = [
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  ];
  const right: V3 = f.mirrored
    ? [-vb.right[0], -vb.right[1], -vb.right[2]]
    : vb.right;
  const up = vb.up;
  // depth from a plane beyond the model on the camera's side
  const P = mesh.positions;
  let far = 0;
  for (let i = 0; i < P.length; i += 3)
    far = Math.max(far, Math.hypot(P[i]!, P[i + 1]!, P[i + 2]!));
  const C = 2 * far + 1;
  const [ox, oy] = f.origin;
  const m = f.mpp;
  return {
    W,
    H,
    perspective: false,
    project: (x, y, z) => [
      ox + (x * right[0] + y * right[1] + z * right[2]) / m,
      oy - (x * up[0] + y * up[1] + z * up[2]) / m,
      C - (x * toCam[0] + y * toCam[1] + z * toCam[2]),
    ],
    unproject(px, py, d) {
      const s = (px - ox) * m;
      const t = (oy - py) * m;
      return [0, 1, 2].map(
        (k) => right[k]! * s + up[k]! * t + toCam[k]! * (C - d),
      ) as V3;
    },
    dir: () => [-toCam[0], -toCam[1], -toCam[2]],
    mpp: () => m,
  };
}

// ---------------------------------------------------------------- render

type Win = { x: number; y: number; w: number; h: number; s: number };

type View = {
  ow: number;
  oh: number;
  rgb: Uint8Array;
  /** Per output px: depth of the nearest surface (Infinity: none). */
  depth: Float64Array;
  /** Per output px: body number of the nearest surface (-1: none). */
  body: Int32Array;
};

type Prepared = {
  mesh: RegionMesh;
  colours: Float32Array;
  glass: Uint8Array;
  /** Body number per triangle (in the sheet's body list). */
  triBody: Int32Array;
};

const LIGHT: V3 = (() => {
  const l: V3 = [0.35, 0.8, 0.5];
  const n = Math.hypot(...l);
  return [l[0] / n, l[1] / n, l[2] / n];
})();
const BG = 0.13;

/** The model in its colours through the camera over a window of the picture, scaled by s. */
function renderView(p: Prepared, cam: Cam, win: Win, glassAlpha: number): View {
  const ss = 2;
  const ow = Math.max(1, Math.round(win.w * win.s));
  const oh = Math.max(1, Math.round(win.h * win.s));
  const w = ow * ss;
  const h = oh * ss;
  const k = win.s * ss;
  const P = p.mesh.positions;
  const T = p.mesh.triangles;
  const nv = P.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const Z = new Float64Array(nv);
  for (let i = 0; i < nv; i++) {
    const q = cam.project(P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!);
    if (!q) {
      Z[i] = -1;
      continue;
    }
    X[i] = (q[0] - win.x) * k;
    Y[i] = (q[1] - win.y) * k;
    Z[i] = q[2];
  }
  // key: larger is nearer, linear on the screen (1/depth for a perspective camera)
  const key = (d: number) => (cam.perspective ? 1 / d : -d);
  const kz = new Float64Array(w * h).fill(-Infinity);
  const gz = new Float64Array(w * h).fill(-Infinity);
  const col = new Float32Array(w * h * 3).fill(BG);
  const gcol = new Float32Array(w * h * 3);
  const bod = new Int32Array(w * h).fill(-1);
  const gbod = new Int32Array(w * h).fill(-1);
  const nt = T.length / 3;
  for (let t = 0; t < nt; t++) {
    const ia = T[3 * t]!;
    const ib = T[3 * t + 1]!;
    const ic = T[3 * t + 2]!;
    if (Z[ia]! <= 0 || Z[ib]! <= 0 || Z[ic]! <= 0) continue;
    const ax = X[ia]!;
    const ay = Y[ia]!;
    const bx = X[ib]!;
    const by = Y[ib]!;
    const cx = X[ic]!;
    const cy = Y[ic]!;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) continue;
    const minX = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
    const maxX = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const minY = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
    const maxY = Math.min(h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    if (minX > maxX || minY > maxY) continue;
    const u = [0, 1, 2].map((j) => P[3 * ib + j]! - P[3 * ia + j]!);
    const v = [0, 1, 2].map((j) => P[3 * ic + j]! - P[3 * ia + j]!);
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const nl = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    const dv = cam.dir(P[3 * ia]!, P[3 * ia + 1]!, P[3 * ia + 2]!);
    const sgn = n[0]! * dv[0] + n[1]! * dv[1] + n[2]! * dv[2] > 0 ? -1 : 1;
    const lam = Math.max(
      0,
      (sgn * (n[0]! * LIGHT[0] + n[1]! * LIGHT[1] + n[2]! * LIGHT[2])) / nl,
    );
    const glass = p.glass[t] === 1;
    const sh = glass ? 0.6 + 0.55 * lam : 0.3 + 0.8 * lam;
    const r = p.colours[3 * t]! * sh;
    const g = p.colours[3 * t + 1]! * sh;
    const b = p.colours[3 * t + 2]! * sh;
    const ka = key(Z[ia]!);
    const kb = key(Z[ib]!);
    const kc = key(Z[ic]!);
    const zb = glass ? gz : kz;
    const cb = glass ? gcol : col;
    const bb = glass ? gbod : bod;
    const body = p.triBody[t]!;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const l1 = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area;
        const l2 = ((ax - px) * (by - py) - (bx - px) * (ay - py)) / area;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const z = l0 * ka + l1 * kb + l2 * kc;
        const i = y * w + x;
        if (z > zb[i]!) {
          zb[i] = z;
          cb[3 * i] = r;
          cb[3 * i + 1] = g;
          cb[3 * i + 2] = b;
          bb[i] = body;
        }
      }
    }
  }
  const rgb = new Uint8Array(ow * oh * 3);
  const depth = new Float64Array(ow * oh).fill(Infinity);
  const body = new Int32Array(ow * oh).fill(-1);
  const fromKey = (z: number) => (cam.perspective ? 1 / z : -z);
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      const acc = [0, 0, 0];
      let best = -Infinity;
      let bb = -1;
      for (let j = 0; j < ss; j++)
        for (let i = 0; i < ss; i++) {
          const q = (y * ss + j) * w + x * ss + i;
          let c0 = col[3 * q]!;
          let c1 = col[3 * q + 1]!;
          let c2 = col[3 * q + 2]!;
          let zq = kz[q]!;
          let bq = bod[q]!;
          if (gz[q]! > kz[q]!) {
            c0 = c0 * (1 - glassAlpha) + gcol[3 * q]! * glassAlpha;
            c1 = c1 * (1 - glassAlpha) + gcol[3 * q + 1]! * glassAlpha;
            c2 = c2 * (1 - glassAlpha) + gcol[3 * q + 2]! * glassAlpha;
            zq = gz[q]!;
            bq = gbod[q]!;
          }
          acc[0] += c0;
          acc[1] += c1;
          acc[2] += c2;
          if (zq > best) ((best = zq), (bb = bq));
        }
      const o = y * ow + x;
      for (let c = 0; c < 3; c++)
        rgb[3 * o + c] = Math.min(255, Math.round((255 * acc[c]!) / (ss * ss)));
      if (best > -Infinity) {
        depth[o] = fromKey(best);
        body[o] = bb;
      }
    }
  return { ow, oh, rgb, depth, body };
}

// ---------------------------------------------------------------- edges

type Edges = {
  pos: Float64Array;
  /** a, b (welded corners), body, kind (0 silhouette or open, 1 fold, 2 seam). */
  list: Int32Array;
};

/** The silhouette, fold and seam edges of the model seen from this camera (hidden not yet removed). */
function edgesOf(
  p: Prepared,
  cam: Cam,
  fold: number,
  seams: PictureSheetSpec["seams"],
): Edges {
  const P = p.mesh.positions;
  const T = p.mesh.triangles;
  const nt = T.length / 3;
  const keyOf = new Map<string, number>();
  const wpos: number[] = [];
  const weld = new Int32Array(P.length / 3);
  const q = 1e-6;
  for (let i = 0; i < P.length / 3; i++) {
    const k = `${Math.round(P[3 * i]! / q)},${Math.round(P[3 * i + 1]! / q)},${Math.round(P[3 * i + 2]! / q)}`;
    let id = keyOf.get(k);
    if (id === undefined) {
      id = wpos.length / 3;
      keyOf.set(k, id);
      wpos.push(P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!);
    }
    weld[i] = id;
  }
  const N = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    const a = 3 * T[3 * t]!;
    const b = 3 * T[3 * t + 1]!;
    const c = 3 * T[3 * t + 2]!;
    const u = [P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!];
    const v = [P[c]! - P[a]!, P[c + 1]! - P[a + 1]!, P[c + 2]! - P[a + 2]!];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    N[3 * t] = n[0]! / l;
    N[3 * t + 1] = n[1]! / l;
    N[3 * t + 2] = n[2]! / l;
  }
  const seamKey = (t: number): string => {
    const name = p.mesh.regions[p.mesh.region[t]!]!.name;
    if (seams === "material") return materialOfRegion(name) ?? "";
    if (seams === "body") return bodyOfRegion(name);
    return name;
  };
  const nv = wpos.length / 3;
  const emap = new Map<number, number[]>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = weld[T[3 * t + k]!]!;
      const b = weld[T[3 * t + ((k + 1) % 3)]!]!;
      if (a === b) continue;
      const e = Math.min(a, b) * nv + Math.max(a, b);
      const l = emap.get(e);
      if (l) l.push(t);
      else emap.set(e, [t]);
    }
  const cosF = Math.cos((fold * Math.PI) / 180);
  const out: number[] = [];
  for (const [e, ts] of emap) {
    const a = Math.floor(e / nv);
    const b = e % nv;
    const t0 = ts[0]!;
    let kind = -1;
    if (ts.length !== 2) kind = 0;
    else {
      const t1 = ts[1]!;
      const m: V3 = [
        (wpos[3 * a]! + wpos[3 * b]!) / 2,
        (wpos[3 * a + 1]! + wpos[3 * b + 1]!) / 2,
        (wpos[3 * a + 2]! + wpos[3 * b + 2]!) / 2,
      ];
      const d = cam.dir(m[0], m[1], m[2]);
      const f0 =
        N[3 * t0]! * d[0] + N[3 * t0 + 1]! * d[1] + N[3 * t0 + 2]! * d[2];
      const f1 =
        N[3 * t1]! * d[0] + N[3 * t1 + 1]! * d[1] + N[3 * t1 + 2]! * d[2];
      const dot =
        N[3 * t0]! * N[3 * t1]! +
        N[3 * t0 + 1]! * N[3 * t1 + 1]! +
        N[3 * t0 + 2]! * N[3 * t1 + 2]!;
      if (f0 * f1 < 0) kind = 0;
      else if (dot < cosF) kind = 1;
      else if (seams !== "none" && seamKey(t0) !== seamKey(t1)) kind = 2;
      else if (p.triBody[t0] !== p.triBody[t1]) kind = 2;
    }
    if (kind >= 0) out.push(a, b, p.triBody[t0]!, kind);
  }
  return { pos: Float64Array.from(wpos), list: Int32Array.from(out) };
}

/** The seen edges as svg polylines (output px of the window), per body. */
function edgeSvg(
  E: Edges,
  cam: Cam,
  win: Win,
  V: View,
  bodies: string[],
  dx: number,
  dy: number,
  sw: number,
): { svg: string; drawn: Set<number> } {
  const k = win.s;
  const seen = (ox: number, oy: number, d: number) => {
    const x = Math.floor(ox);
    const y = Math.floor(oy);
    if (x < 0 || y < 0 || x >= V.ow || y >= V.oh) return false;
    let far = -Infinity;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const xx = x + i;
        const yy = y + j;
        if (xx < 0 || yy < 0 || xx >= V.ow || yy >= V.oh) continue;
        const v = V.depth[yy * V.ow + xx]!;
        if (Number.isFinite(v)) far = Math.max(far, v);
      }
    if (far === -Infinity) return true;
    return (
      d <=
      far * (cam.perspective ? 1.004 : 1) +
        (cam.perspective ? 0 : 0.004 * far + 1e-3)
    );
  };
  const paths = new Map<number, string[]>();
  const L = E.list;
  const P = E.pos;
  for (let e = 0; e < L.length; e += 4) {
    const a = L[e]!;
    const b = L[e + 1]!;
    const body = L[e + 2]!;
    const A: V3 = [P[3 * a]!, P[3 * a + 1]!, P[3 * a + 2]!];
    const B: V3 = [P[3 * b]!, P[3 * b + 1]!, P[3 * b + 2]!];
    const pa = cam.project(A[0], A[1], A[2]);
    const pb = cam.project(B[0], B[1], B[2]);
    if (!pa || !pb) continue;
    const ax = (pa[0] - win.x) * k;
    const ay = (pa[1] - win.y) * k;
    const bx = (pb[0] - win.x) * k;
    const by = (pb[1] - win.y) * k;
    if (
      (ax < 0 && bx < 0) ||
      (ay < 0 && by < 0) ||
      (ax > V.ow && bx > V.ow) ||
      (ay > V.oh && by > V.oh)
    )
      continue;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 1.5));
    let run: string[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const l = paths.get(body) ?? [];
        l.push(run.join(" "));
        paths.set(body, l);
      }
      run = [];
    };
    for (let s = 0; s <= n; s++) {
      const f = s / n;
      const X: V3 = [
        A[0] + (B[0] - A[0]) * f,
        A[1] + (B[1] - A[1]) * f,
        A[2] + (B[2] - A[2]) * f,
      ];
      const q = cam.project(X[0], X[1], X[2]);
      if (!q) {
        flush();
        continue;
      }
      const ox = (q[0] - win.x) * k;
      const oy = (q[1] - win.y) * k;
      if (seen(ox, oy, q[2]))
        run.push(`${(ox + dx).toFixed(1)},${(oy + dy).toFixed(1)}`);
      else flush();
    }
    flush();
  }
  const out: string[] = [];
  for (const [b, l] of paths)
    out.push(
      `<g stroke="${BODY_COLOURS[b % BODY_COLOURS.length]}" stroke-width="${sw}" fill="none" stroke-opacity="0.95" stroke-linejoin="round">${l.map((q) => `<polyline points="${q}"/>`).join("")}</g>`,
    );
  void bodies;
  return { svg: out.join(""), drawn: new Set(paths.keys()) };
}

// ---------------------------------------------------------------- masks and gaps

async function maskBytes(
  m: SheetMask,
  W: number,
  H: number,
): Promise<Uint8Array> {
  if (m instanceof Uint8Array) {
    if (m.length !== W * H)
      throw new SheetError(
        `a mask of ${m.length} bytes is not the picture's ${W} x ${H}.`,
        "a mask of the picture's size, one byte per px (255 inside)",
      );
    return m;
  }
  const out = new Uint8Array(W * H);
  if (typeof m === "string") {
    const r = await decode(m);
    if (r.width !== W || r.height !== H)
      throw new SheetError(
        `mask ${m} is ${r.width} x ${r.height} px, the picture ${W} x ${H} px.`,
        "give the mask made on this picture",
      );
    for (let i = 0; i < W * H; i++)
      out[i] = r.data[i * r.channels]! >= 128 ? 255 : 0;
    return out;
  }
  const list: Pt[][] = Array.isArray(m[0]?.[0]) ? (m as Pt[][]) : [m as Pt[]];
  for (const poly of list) {
    const c = maskFromPolygon(poly, W, H);
    for (let i = 0; i < W * H; i++) if (c.a[i]! >= 0.5) out[i] = 255;
  }
  return out;
}

/**
 * A picture's outline from the picture itself: the background colour is the per-channel median of
 * its border pixels; the background is every pixel reached from the border through pixels within
 * `tolerance` of that colour (largest channel difference, 0..255), so a dark part inside the model
 * stays inside. Returns the mask (255 inside) and how it was found.
 */
export function outlineFromPicture(
  pic: Raster,
  tolerance = 24,
): {
  mask: Uint8Array;
  background: [number, number, number];
  borderShare: number;
  inside: number;
} {
  const { width: W, height: H, channels: C, data } = pic;
  const border: number[] = [];
  for (let x = 0; x < W; x++) border.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y++) border.push(y * W, y * W + W - 1);
  const bg = [0, 1, 2].map((c) => {
    const v = border
      .map((i) => data[i * C + Math.min(c, C - 1)]!)
      .sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)]!;
  }) as [number, number, number];
  const near = (i: number) => {
    let d = 0;
    for (let c = 0; c < 3; c++)
      d = Math.max(d, Math.abs(data[i * C + Math.min(c, C - 1)]! - bg[c]));
    return d <= tolerance;
  };
  const back = new Uint8Array(W * H);
  const stack: number[] = [];
  let onBorder = 0;
  for (const i of border)
    if (near(i)) {
      onBorder++;
      if (!back[i]) ((back[i] = 1), stack.push(i));
    }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % W;
    const y = (i - x) / W;
    const nb = [
      x > 0 ? i - 1 : -1,
      x < W - 1 ? i + 1 : -1,
      y > 0 ? i - W : -1,
      y < H - 1 ? i + W : -1,
    ];
    for (const j of nb)
      if (j >= 0 && !back[j] && near(j)) ((back[j] = 1), stack.push(j));
  }
  const mask = new Uint8Array(W * H);
  let inside = 0;
  for (let i = 0; i < W * H; i++) if (!back[i]) ((mask[i] = 255), inside++);
  return {
    mask,
    background: bg,
    borderShare: onBorder / border.length,
    inside: inside / (W * H),
  };
}

/** Border cells of a mask over the window: set cells with an unset 4-neighbour inside it. */
function border(m: Uint8Array, w: number, h: number): Uint8Array {
  const b = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!m[i]) continue;
      if (!m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) b[i] = 1;
    }
  return b;
}

function gapOf(
  model: Uint8Array,
  pic: Uint8Array,
  V: View,
  cam: Cam,
  win: Win,
): RegionGap | null {
  const w = V.ow;
  const h = V.oh;
  const bm = border(model, w, h);
  const bp = border(pic, w, h);
  let nm = 0;
  let np = 0;
  for (let i = 0; i < w * h; i++) ((nm += bm[i]!), (np += bp[i]!));
  if (!np || !nm) return null;
  const dm = distanceTo(bm, w, h);
  const dp = distanceTo(bp, w, h);
  const all: number[] = [];
  let worst = -1;
  let wi = -1;
  let fromModel = true;
  const depths: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (bm[i]) {
      const d = dp[i]!;
      all.push(d);
      if (Number.isFinite(V.depth[i]!)) depths.push(V.depth[i]!);
      if (d > worst) ((worst = d), (wi = i), (fromModel = true));
    }
    if (bp[i]) {
      const d = dm[i]!;
      all.push(d);
      if (d > worst) ((worst = d), (wi = i), (fromModel = false));
    }
  }
  all.sort((a, b) => a - b);
  depths.sort((a, b) => a - b);
  const med = all[Math.floor(all.length / 2)]! / win.s;
  const big = worst / win.s;
  const dMed = depths.length ? depths[Math.floor(depths.length / 2)]! : 1;
  // the model point at (or nearest to) the largest gap
  let mi = wi;
  if (!fromModel) {
    let best = Infinity;
    const x0 = wi % w;
    const y0 = Math.floor(wi / w);
    for (let i = 0; i < w * h; i++)
      if (bm[i]) {
        const d = ((i % w) - x0) ** 2 + (Math.floor(i / w) - y0) ** 2;
        if (d < best) ((best = d), (mi = i));
      }
  }
  const at: Pt = [
    win.x + ((wi % w) + 0.5) / win.s,
    win.y + (Math.floor(wi / w) + 0.5) / win.s,
  ];
  const md = V.depth[mi]!;
  const model3: V3 | null = Number.isFinite(md)
    ? cam.unproject(
        win.x + ((mi % w) + 0.5) / win.s,
        win.y + (Math.floor(mi / w) + 0.5) / win.s,
        md,
      )
    : null;
  // which way: the model's border outside the picture's mask, or the picture's border outside the model
  const way: "out" | "in" = fromModel
    ? pic[wi]
      ? "in"
      : "out"
    : model[wi]
      ? "out"
      : "in";
  let a = 0;
  let b = 0;
  let both = 0;
  let mo = 0;
  let po = 0;
  for (let i = 0; i < w * h; i++) {
    if (model[i]) a++;
    if (pic[i]) b++;
    if (model[i] && pic[i]) both++;
    else if (model[i]) mo++;
    else if (pic[i]) po++;
  }
  const dAt =
    fromModel && Number.isFinite(V.depth[wi]!)
      ? V.depth[wi]!
      : Number.isFinite(md)
        ? md
        : dMed;
  return {
    median: med,
    largest: big,
    medianM: med * cam.mpp(dMed),
    largestM: big * cam.mpp(dAt),
    at,
    model: model3,
    way,
    modelOutside: a ? mo / a : 0,
    pictureOutside: b ? po / b : 0,
    overlap: a + b - both ? both / (a + b - both) : 1,
  };
}

// ---------------------------------------------------------------- composition

function resample(
  pic: Raster,
  win: Win,
  ow: number,
  oh: number,
  dim = 1,
): Uint8Array {
  const out = new Uint8Array(ow * oh * 3);
  const W = pic.width;
  const H = pic.height;
  const ch = pic.channels;
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      const sx = Math.min(W - 1, Math.max(0, win.x + (x + 0.5) / win.s - 0.5));
      const sy = Math.min(H - 1, Math.max(0, win.y + (y + 0.5) / win.s - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(W - 1, x0 + 1);
      const y1 = Math.min(H - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let c = 0; c < 3; c++) {
        const k = Math.min(c, ch - 1);
        const v =
          (pic.data[(y0 * W + x0) * ch + k]! * (1 - fx) +
            pic.data[(y0 * W + x1) * ch + k]! * fx) *
            (1 - fy) +
          (pic.data[(y1 * W + x0) * ch + k]! * (1 - fx) +
            pic.data[(y1 * W + x1) * ch + k]! * fx) *
            fy;
        out[3 * (y * ow + x) + c] = Math.round(v * dim);
      }
    }
  return out;
}

/** Cells of a picture mask over a window at its output scale. */
function maskWindow(
  m: Uint8Array,
  W: number,
  H: number,
  win: Win,
  ow: number,
  oh: number,
): Uint8Array {
  const out = new Uint8Array(ow * oh);
  for (let y = 0; y < oh; y++)
    for (let x = 0; x < ow; x++) {
      const sx = Math.floor(win.x + (x + 0.5) / win.s);
      const sy = Math.floor(win.y + (y + 0.5) / win.s);
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      out[y * ow + x] = m[sy * W + sx]! ? 1 : 0;
    }
  return out;
}

const esc = (s: string) =>
  s.replace(/[<>&"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : "&quot;",
  );

const HEAD = 28;
const GAP = 6;
const LINE = 20;

/** Panels side by side with a title each, footer text lines, an svg layer; written as PNG. */
async function writeSheet(
  panels: { rgb: Uint8Array; title: string; svg?: string }[],
  ow: number,
  oh: number,
  footer: string[],
  file: string,
): Promise<void> {
  const Wt = panels.length * (ow + GAP) - GAP;
  // footer lines wrapped to the sheet's width (about 7.6 px per character at 14 px)
  const per = Math.max(40, Math.floor((Wt - 16) / 7.6));
  footer = footer.flatMap((l) => {
    const out: string[] = [];
    let rest = l;
    while (rest.length > per) {
      let cut = rest.lastIndexOf(" ", per);
      if (cut < per / 2) cut = per;
      out.push(rest.slice(0, cut));
      rest = `  ${rest.slice(cut).trimStart()}`;
    }
    out.push(rest);
    return out;
  });
  const Ht = HEAD + oh + (footer.length ? footer.length * LINE + 8 : 0);
  const data = new Uint8Array(Wt * Ht * 3).fill(24);
  panels.forEach((p, i) => {
    const x0 = i * (ow + GAP);
    for (let y = 0; y < oh; y++)
      for (let x = 0; x < ow; x++)
        for (let c = 0; c < 3; c++)
          data[3 * ((y + HEAD) * Wt + x0 + x) + c] =
            p.rgb[3 * (y * ow + x) + c]!;
  });
  const fs0 = 16;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Wt}" height="${Ht}">`,
    ...panels.map(
      (p, i) =>
        `<text x="${i * (ow + GAP) + 8}" y="${HEAD - 9}" fill="#fff" font-size="${fs0}" font-family="sans-serif">${esc(p.title)}</text>${p.svg ?? ""}`,
    ),
    ...footer.map(
      (l, j) =>
        `<text x="8" y="${HEAD + oh + 4 + (j + 1) * LINE - 5}" fill="#e8e8e8" font-size="14" font-family="sans-serif">${esc(l)}</text>`,
    ),
    "</svg>",
  ].join("");
  const png = await encodePng({ width: Wt, height: Ht, channels: 3, data });
  await renderCrop(
    png,
    { x: 0, y: 0, w: Wt, h: Ht },
    1,
    { left: 0, top: 0 },
    svg,
    file,
  );
}

function legendSvg(
  drawn: Set<number>,
  bodies: string[],
  dx: number,
  dy: number,
): string {
  const list = [...drawn].sort((a, b) => a - b);
  if (!list.length) return "";
  const fs0 = 13;
  const wl = 12 + Math.max(...list.map((b) => bodies[b]!.length)) * 7.5;
  return (
    `<rect x="${dx}" y="${dy}" width="${wl.toFixed(0)}" height="${list.length * (fs0 + 3) + 8}" fill="#000" fill-opacity="0.6"/>` +
    list
      .map(
        (b, i) =>
          `<text x="${dx + 5}" y="${dy + (i + 1) * (fs0 + 3)}" font-size="${fs0}" fill="${BODY_COLOURS[b % BODY_COLOURS.length]}" font-family="sans-serif">${esc(bodies[b]!)}</text>`,
      )
      .join("")
  );
}

const f2 = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
const f3 = (v: number) => v.toFixed(3);

function gapText(g: RegionGap): string {
  return `silhouette gap median ${f2(g.median)} px (${f3(g.medianM)} m), largest ${f2(g.largest)} px (${f3(g.largestM)} m) at picture (${Math.round(g.at[0])}, ${Math.round(g.at[1])})${g.model ? `, model [${g.model.map((v) => v.toFixed(2)).join(", ")}] m` : ""} (the model ${g.way === "out" ? "stands outside the picture's outline" : "falls short of it"} there); overlap ${Math.round(g.overlap * 100)} %, model outside ${Math.round(g.modelOutside * 100)} %, picture outside the model ${Math.round(g.pictureOutside * 100)} %`;
}

// ---------------------------------------------------------------- the call

function prepare(
  mesh: RegionMesh,
  materials: Record<string, MaterialSpec> | undefined,
  colours: SheetColours | undefined,
  bodyIndex: Map<string, number>,
  bodies: string[],
): Prepared {
  const nt = mesh.triangles.length / 3;
  const look = colours ?? materialLook(mesh, materials ?? {});
  const glass = new Uint8Array(nt);
  const gm = look.regionMaterials ?? {};
  const triBody = new Int32Array(nt);
  const regBody = mesh.regions.map((r) => {
    const b = bodyOfRegion(r.name);
    if (!bodyIndex.has(b)) {
      bodyIndex.set(b, bodies.length);
      bodies.push(b);
    }
    return bodyIndex.get(b)!;
  });
  for (let t = 0; t < nt; t++) {
    const name = mesh.regions[mesh.region[t]!]!.name;
    if (gm[name] === "glass") glass[t] = 1;
    triBody[t] = regBody[mesh.region[t]!]!;
  }
  if (look.faceColors.length !== nt * 3)
    throw new SheetError(
      `colours give ${look.faceColors.length / 3} triangles, the mesh has ${nt}.`,
      "one rgb (0..1) per triangle, or leave colours out and give materials",
    );
  return { mesh, colours: look.faceColors, glass, triBody };
}

/** The triangles of a region's body (by region name prefix), with the copy chosen. */
function regionTris(
  mesh: RegionMesh,
  r: SheetRegion,
  cam: Cam,
): { tris: number[]; note: string } {
  const names = [r.body!].flat();
  const want = new Set<number>();
  mesh.regions.forEach((g, i) => {
    if (
      names.some(
        (n) =>
          g.name === n ||
          g.op === n ||
          g.name.startsWith(`${n}:`) ||
          bodyOfRegion(g.name) === n,
      )
    )
      want.add(i);
  });
  const P = mesh.positions;
  const T = mesh.triangles;
  const all: number[] = [];
  for (let t = 0; t < mesh.region.length; t++)
    if (want.has(mesh.region[t]!)) all.push(t);
  if (!all.length)
    throw new SheetError(
      `region ${r.name}: no triangles of body ${JSON.stringify(r.body)}.`,
      `name a body of the model (${[...new Set(mesh.regions.map((g) => bodyOfRegion(g.name)))].slice(0, 10).join(", ")}) or give a box: [x, y, w, h] in picture px`,
    );
  const side = r.side ?? "near";
  if (side === "both") return { tris: all, note: "" };
  // a mirrored pair: no corner on the centre plane
  let centred = false;
  for (const t of all)
    for (let k = 0; k < 3; k++)
      if (Math.abs(P[3 * T[3 * t + k]!]!) < 1e-6) centred = true;
  if (centred && side === "near") return { tris: all, note: "" };
  const cx = (t: number) =>
    P[3 * T[3 * t]!]! + P[3 * T[3 * t + 1]!]! + P[3 * T[3 * t + 2]!]!;
  const plus = all.filter((t) => cx(t) > 0);
  const minus = all.filter((t) => cx(t) <= 0);
  if (!plus.length || !minus.length) return { tris: all, note: "" };
  if (side === "+x") return { tris: plus, note: " (+x copy)" };
  if (side === "-x") return { tris: minus, note: " (-x copy)" };
  const meanDepth = (ts: number[]) => {
    let s = 0;
    let n = 0;
    for (const t of ts)
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k]!;
        const q = cam.project(P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!);
        if (q) ((s += q[2]), n++);
      }
    return n ? s / n : Infinity;
  };
  return meanDepth(plus) <= meanDepth(minus)
    ? { tris: plus, note: " (+x copy, nearer the camera)" }
    : { tris: minus, note: " (-x copy, nearer the camera)" };
}

/**
 * A model drawn in its colours through a camera at a picture's size (as the sheet draws it), and
 * its outline mask (255 inside): a generated picture to compare against, for tests and proofs.
 */
export function renderModel(
  mesh: RegionMesh,
  o: {
    camera: SheetCamera;
    width: number;
    height: number;
    materials?: Record<string, MaterialSpec>;
    colours?: SheetColours;
    glass?: number;
  },
): { raster: Raster; mask: Uint8Array } {
  const cam = cameraOf(o.camera, o.width, o.height, mesh);
  const p = prepare(mesh, o.materials, o.colours, new Map(), []);
  const V = renderView(
    p,
    cam,
    { x: 0, y: 0, w: o.width, h: o.height, s: 1 },
    o.glass ?? 0.6,
  );
  return {
    raster: { width: V.ow, height: V.oh, channels: 3, data: V.rgb },
    mask: Uint8Array.from(V.body, (b) => (b >= 0 ? 255 : 0)),
  };
}

/**
 * The picture-camera sheet: picture, model in colour and edges over the picture through the
 * picture's camera, per region the same cropped with the silhouette gap where a mask is given.
 */
export async function pictureSheet(
  mesh: RegionMesh,
  spec: PictureSheetSpec,
): Promise<PictureSheetResult> {
  const t0 = Date.now();
  const pic = await decode(spec.picture);
  const W = pic.width;
  const H = pic.height;
  const cam = cameraOf(spec.camera, W, H, mesh);
  const bodies: string[] = [];
  const bodyIndex = new Map<string, number>();
  const me = prepare(mesh, spec.materials, spec.colours, bodyIndex, bodies);
  const ea = spec.earlier
    ? prepare(
        spec.earlier.mesh,
        spec.earlier.materials ?? spec.materials,
        spec.earlier.colours,
        bodyIndex,
        bodies,
      )
    : null;
  const label = spec.label ?? "model";
  const elabel = spec.earlier?.label ?? "earlier";
  const fold = spec.fold ?? 20;
  const alpha = spec.glass ?? 0.6;
  const E = edgesOf(me, cam, fold, spec.seams ?? "region");
  const name = spec.name ?? "picture";
  fs.mkdirSync(spec.out, { recursive: true });
  const files: string[] = [];
  const lines: string[] = [];
  // no mask: a flat picture's outline (or any picture's, with `background` stated) from the
  // picture itself, written beside the sheet
  let outline = spec.outline ? await maskBytes(spec.outline, W, H) : null;
  let outlineLine = "";
  const auto =
    !outline &&
    spec.background !== false &&
    (spec.background !== undefined || "view" in spec.camera);
  if (auto) {
    const tol = (spec.background || {}).tolerance ?? 24;
    const o = outlineFromPicture(pic, tol);
    outline = o.mask;
    const fMask = path.join(spec.out, `${spec.name ?? "picture"}-outline.png`);
    await encodePng({ width: W, height: H, channels: 1, data: o.mask }, fMask);
    files.push(fMask);
    const hex = o.background
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
    outlineLine = `outline: from the picture itself (no mask given): background #${hex}, the median of its border, flood-filled from the border through pixels within ${tol} of it; ${Math.round(o.inside * 100)} % of the picture inside; mask written to ${fMask}${o.borderShare < 0.8 ? `; warning: only ${Math.round(o.borderShare * 100)} % of the border is that colour, so the background is not one colour: give "outline" (a mask) or a larger "tolerance"` : ""}`;
  }

  // the whole picture: beside (picture | [earlier] | model) and the edges over it at full size
  const sb = Math.min(1, (spec.width ?? 1000) / W);
  const wb: Win = { x: 0, y: 0, w: W, h: H, s: sb };
  const Vb = renderView(me, cam, wb, alpha);
  const panels = [{ rgb: resample(pic, wb, Vb.ow, Vb.oh), title: "picture" }];
  let wholeEarlier: RegionGap | null | undefined;
  if (ea) {
    const Ve = renderView(ea, cam, wb, alpha);
    panels.push({ rgb: Ve.rgb, title: `${elabel} (picture camera)` });
    if (outline) {
      const cov = new Uint8Array(Ve.ow * Ve.oh);
      for (let i = 0; i < cov.length; i++) cov[i] = Ve.body[i]! >= 0 ? 1 : 0;
      wholeEarlier = gapOf(
        cov,
        maskWindow(outline, W, H, wb, Ve.ow, Ve.oh),
        Ve,
        cam,
        wb,
      );
    }
  }
  panels.push({ rgb: Vb.rgb, title: `${label} (picture camera, its colours)` });
  let whole: RegionGap | null = null;
  if (outline) {
    const cov = new Uint8Array(Vb.ow * Vb.oh);
    for (let i = 0; i < cov.length; i++) cov[i] = Vb.body[i]! >= 0 ? 1 : 0;
    whole = gapOf(
      cov,
      maskWindow(outline, W, H, wb, Vb.ow, Vb.oh),
      Vb,
      cam,
      wb,
    );
  }
  const wholeFoot: string[] = [];
  if (whole) wholeFoot.push(`whole: ${gapText(whole)}`);
  if (wholeEarlier) wholeFoot.push(`${elabel}: ${gapText(wholeEarlier)}`);
  const fBeside = path.join(spec.out, `${name}-beside.png`);
  await writeSheet(panels, Vb.ow, Vb.oh, wholeFoot, fBeside);
  files.push(fBeside);
  const so = Math.min(1, 2000 / W);
  const wo: Win = { x: 0, y: 0, w: W, h: H, s: so };
  const Vo = so === sb ? Vb : renderView(me, cam, wo, alpha);
  const eo = edgeSvg(
    E,
    cam,
    wo,
    Vo,
    bodies,
    0,
    HEAD,
    Math.max(1.2, Vo.ow / 1000),
  );
  const fOver = path.join(spec.out, `${name}-over.png`);
  await writeSheet(
    [
      {
        rgb: resample(pic, wo, Vo.ow, Vo.oh, 0.55),
        title: `${label}: silhouette, folds over ${fold} deg and seams over the dimmed picture (hidden edges removed)`,
        svg: eo.svg + legendSvg(eo.drawn, bodies, 4, HEAD + 4),
      },
    ],
    Vo.ow,
    Vo.oh,
    whole ? [`whole: ${gapText(whole)}`] : [],
    fOver,
  );
  files.push(fOver);

  // regions
  const results: SheetRegionResult[] = [];
  const cw = spec.cropWidth ?? 600;
  for (const r of spec.regions ?? []) {
    let box: [number, number, number, number];
    let note = "";
    let bodyTris: Set<number> | null = null;
    if (r.box) box = r.box;
    else if (r.body !== undefined) {
      const rt = regionTris(mesh, r, cam);
      note = rt.note;
      bodyTris = new Set(rt.tris);
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const P = mesh.positions;
      const T = mesh.triangles;
      for (const t of rt.tris)
        for (let k = 0; k < 3; k++) {
          const v = T[3 * t + k]!;
          const q = cam.project(P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!);
          if (!q) continue;
          x0 = Math.min(x0, q[0]);
          y0 = Math.min(y0, q[1]);
          x1 = Math.max(x1, q[0]);
          y1 = Math.max(y1, q[1]);
        }
      if (!Number.isFinite(x0))
        throw new SheetError(
          `region ${r.name}: body ${JSON.stringify(r.body)} is behind the camera.`,
          "give a box: [x, y, w, h] in picture px",
        );
      const m = r.margin ?? Math.max(16, 0.12 * Math.max(x1 - x0, y1 - y0));
      box = [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m];
    } else
      throw new SheetError(
        `region ${r.name} has no place.`,
        `{ "name": "${r.name}", "box": [x, y, w, h] } in picture px, or { "name": "${r.name}", "body": "<body>" }`,
      );
    // clip to the picture
    let [bx, by, bw, bh] = box.map(Math.round) as [
      number,
      number,
      number,
      number,
    ];
    const ex = Math.min(W, bx + bw);
    const ey = Math.min(H, by + bh);
    bx = Math.max(0, bx);
    by = Math.max(0, by);
    bw = ex - bx;
    bh = ey - by;
    if (bw < 4 || bh < 4)
      throw new SheetError(
        `region ${r.name}: its box [${box.map((v) => Math.round(v)).join(", ")}] lies outside the picture (${W} x ${H} px).`,
        "a box inside the picture, or another body",
      );
    let s = cw / bw;
    if (bh * s > 700) s = 700 / bh;
    const win: Win = { x: bx, y: by, w: bw, h: bh, s };
    const V = renderView(me, cam, win, alpha);
    const crop = resample(pic, win, V.ow, V.oh);
    const ed = edgeSvg(E, cam, win, V, bodies, 0, 0, 2);
    const ps: { rgb: Uint8Array; title: string; svg?: string }[] = [
      { rgb: crop, title: `picture: ${r.name}` },
    ];
    let eg: RegionGap | null | undefined;
    // the mask measured here, and the model's cells measured against it
    const own = r.mask ? await maskBytes(r.mask, W, H) : null;
    const pm = own ?? outline;
    const measuredOn = own ? "its mask" : outline ? "the outline" : null;
    const covOf = (
      VV: View,
      p: Prepared,
      tris: Set<number> | null,
    ): Uint8Array => {
      const c = new Uint8Array(VV.ow * VV.oh);
      if (own && tris) {
        // only the body's own cells (its body numbers)
        const want = new Set<number>();
        for (const t of tris) want.add(p.triBody[t]!);
        for (let i = 0; i < c.length; i++) c[i] = want.has(VV.body[i]!) ? 1 : 0;
      } else for (let i = 0; i < c.length; i++) c[i] = VV.body[i]! >= 0 ? 1 : 0;
      return c;
    };
    if (ea) {
      const Ve = renderView(ea, cam, win, alpha);
      ps.push({ rgb: Ve.rgb, title: elabel });
      if (pm) {
        // the earlier build's body by name (its own triangles)
        let et: Set<number> | null = null;
        if (own && r.body !== undefined)
          try {
            et = new Set(regionTris(ea.mesh, r, cam).tris);
          } catch {
            et = null;
          }
        eg = gapOf(
          covOf(Ve, ea, et),
          maskWindow(pm, W, H, win, Ve.ow, Ve.oh),
          Ve,
          cam,
          win,
        );
      }
    }
    ps.push({ rgb: V.rgb, title: label });
    ps.push({
      rgb: resample(pic, win, V.ow, V.oh, 0.55),
      title: "edges over picture",
      svg: ed.svg + legendSvg(ed.drawn, bodies, 4, 4),
    });
    // panel svgs are drawn in panel px: shift the edge panel's
    const n = ps.length;
    ps[n - 1]!.svg =
      `<g transform="translate(${(n - 1) * (V.ow + GAP)},${HEAD})">${ps[n - 1]!.svg}</g>`;
    const gap = pm
      ? gapOf(
          covOf(V, me, bodyTris),
          maskWindow(pm, W, H, win, V.ow, V.oh),
          V,
          cam,
          win,
        )
      : null;
    const foot: string[] = [];
    if (gap) foot.push(`${label}: ${gapText(gap)}`);
    if (eg) foot.push(`${elabel}: ${gapText(eg)}`);
    if (!pm) foot.push("no mask for this region: drawn only");
    // two regions of one name (a box and a body) get files of their own: -2, -3, ...
    const stem = `${name}-${r.name.replace(/[^\w.-]+/g, "_")}`;
    let file = path.join(spec.out, `${stem}.png`);
    for (let n = 2; files.includes(file); n++)
      file = path.join(spec.out, `${stem}-${n}.png`);
    await writeSheet(ps, V.ow, V.oh, foot, file);
    files.push(file);
    results.push({
      name: r.name + note,
      box: [bx, by, bw, bh],
      file,
      gap,
      ...(ea ? { earlierGap: eg ?? null } : {}),
      measuredOn,
    });
  }
  // reply: the worst region first
  const measured = results.filter((r) => r.gap);
  measured.sort((a, b) => b.gap!.median - a.gap!.median);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const camText = cam.perspective
    ? "the picture's perspective camera"
    : `the flat ${(spec.camera as { view: string }).view} view at ${(spec.camera as { mpp: number }).mpp} m/px`;
  if (measured.length) {
    const w0 = measured[0]!;
    lines.push(
      `picture sheet: ${results.length} region${results.length === 1 ? "" : "s"} through ${camText}; worst ${w0.name}: ${gapText(w0.gap!)}; next: open ${w0.file} and restate that part (${secs} s)`,
    );
  } else
    lines.push(
      `picture sheet: ${results.length} region${results.length === 1 ? "" : "s"} through ${camText}${outline ? "" : "; no mask given, so no gaps (give outline or a region mask)"}; open ${fOver} (${secs} s)`,
    );
  if (outlineLine) lines.push(outlineLine);
  if (whole)
    lines.push(
      `whole: ${gapText(whole)}${wholeEarlier ? `; ${elabel} median ${f2(wholeEarlier.median)} px, largest ${f2(wholeEarlier.largest)} px` : ""}`,
    );
  for (const r of measured)
    lines.push(
      `region ${r.name} (on ${r.measuredOn}): median ${f2(r.gap!.median)} px (${f3(r.gap!.medianM)} m), largest ${f2(r.gap!.largest)} px (${f3(r.gap!.largestM)} m) at (${Math.round(r.gap!.at[0])}, ${Math.round(r.gap!.at[1])}), the model ${r.gap!.way === "out" ? "outside" : "short"}, overlap ${Math.round(r.gap!.overlap * 100)} %${r.earlierGap ? `; ${elabel} median ${f2(r.earlierGap.median)} px, largest ${f2(r.earlierGap.largest)} px, overlap ${Math.round(r.earlierGap.overlap * 100)} %` : ""}`,
    );
  for (const r of results.filter((x) => !x.gap))
    lines.push(`region ${r.name}: drawn only (no mask)`);
  lines.push(`sheets: ${files.join(", ")}`);
  return {
    files,
    regions: results,
    whole: { gap: whole, ...(ea ? { earlierGap: wholeEarlier ?? null } : {}) },
    lines,
  };
}
