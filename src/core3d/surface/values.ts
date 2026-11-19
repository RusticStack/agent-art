// Values and light from a look picture, in one call. The look picture is a finished render or photo
// of the asset seen through a fitted camera. Per material, its visible faces are sampled in the
// picture (markings, edge lines, face borders and outliers left out), grouped by face direction (up,
// toward the light, away from it, under), and set beside what our flat studio gives them. Then the
// studio's light (key direction and strength, light from above, ambient, fill) is solved once for
// all materials, and each material's base colour after it, so that our sheet shows the picture's
// values. `apply` writes them as statements: the base colours into the assignments, the light into
// `doc.surface.look`, which sheets take as their look.
//
// The light model is the studio's own (look/page/studio.js), checked against its light probe
// (`look.probe`, handover/P4.6/calibrate.ts): a directional light adds intensity x max(0, n.l) / pi
// to a white diffuse surface; the ambient is a hemisphere light (sky white, the underside colour
// below) adding intensity x mix(underside, white, (1 + n.up) / 2) / pi; the studio environment adds
// env(n) x its intensity, env measured on 26 normals and fitted with nine spherical harmonics. Fill
// and rim turn with the camera; key, light from above and ambient stay with the model. The baked
// occlusion darkens the indirect part (ambient, environment) as the textured sheet does.

import { readFileSync } from "node:fs";
import { readImage } from "../../base/image.js";
import type { AssetDoc, EditResult, JsonObject } from "../doc/types.ts";
import { setSection } from "../doc/edit.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { FLAT_STUDIO, HARD_KEY } from "../look/sheet.ts";
import type { LookLight, LookPreset } from "../look/sheet.ts";
import { Bvh } from "./bvh.ts";
import type { GuidePicture, PictureCamera } from "./guide.ts";
import { projectToPicture } from "./guide.ts";
import { triRender } from "../ref/lookcam.ts";
import { edt } from "../ref/camera.ts";
import type { AppliedMaterial } from "./layers.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type { PlaneName } from "../kernel/exact/section.ts";
import type { Assignment } from "./materials.ts";
import type { SurfaceResult } from "./statements.ts";
import { surfaceOf } from "./statements.ts";
import { coloursRoute } from "./colours.ts";
import type { ColoursOptions, ColoursResult } from "./colours.ts";

type V3 = [number, number, number];

const PI = Math.PI;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: ArrayLike<number>): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
export const toSrgb = (l: number) =>
  255 *
  (l <= 0.0031308
    ? Math.max(0, l) * 12.92
    : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
export const lumLin = (c: ArrayLike<number>) =>
  0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** sRGB luminance 0..255 of a linear colour (the sheet's value check reads values this way). */
export const value8 = (lin: ArrayLike<number>) =>
  0.2126 * toSrgb(lin[0]) + 0.7152 * toSrgb(lin[1]) + 0.0722 * toSrgb(lin[2]);
export const hexOf = (srgb: ArrayLike<number>) =>
  `#${[0, 1, 2]
    .map((c) =>
      Math.round(Math.max(0, Math.min(255, srgb[c])))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
export const parseHex = (h: string): V3 => {
  const v = h.replace("#", "");
  const s = v.length === 3 ? [...v].map((c) => c + c).join("") : v;
  if (!/^[0-9a-fA-F]{6}$/.test(s))
    throw new Error(`colour "${h}" must be "#rrggbb"`);
  return [0, 2, 4].map((k) => parseInt(s.slice(k, k + 2), 16)) as V3;
};
const colourRgb = (c: string | [number, number, number]): V3 =>
  Array.isArray(c) ? [c[0] * 255, c[1] * 255, c[2] * 255] : parseHex(c);

// ---------------------------------------------------------------- the studio's light, as a model

/**
 * The studio environment (textured mode, intensity 1) on a white rough square, linear, measured on
 * the 26 normals of a 3 x 3 x 3 grid with the light probe (handover/P4.6/calibrate.ts). Order: x,
 * then y, then z, each -1, 0, 1, the centre left out.
 */
// Measured on the cpu renderer (package B5, the renderer of record). The browser's numbers were
// 0.2384, 0.2122, 0.2542, 0.4072, 0.4621, 0.5333, 0.6376, 0.8148, 0.9131, 0.2159, 0.15, 0.2122,
// 0.4287, 0.4793, 0.6939, 0.8714, 0.855, 0.2664, 0.2195, 0.2423, 0.4793, 0.4452, 0.4125, 0.6867,
// 0.7084, 0.6514.
const ENV_MEASURED = [
  0.2582, 0.2307, 0.3095, 0.4233, 0.5089, 0.5647, 0.6514, 0.7835, 0.7758,
  0.2346, 0.162, 0.2307, 0.4452, 0.5271, 0.6867, 0.8714, 0.807, 0.2918, 0.2462,
  0.2623, 0.4678, 0.4508, 0.4397, 0.6376, 0.6867, 0.6795,
];
const ENV_NORMALS: V3[] = [];
for (const x of [-1, 0, 1])
  for (const y of [-1, 0, 1])
    for (const z of [-1, 0, 1])
      if (x || y || z) ENV_NORMALS.push(unit([x, y, z]));

const sh9 = (n: ArrayLike<number>) => {
  const x = n[0],
    y = n[1],
    z = n[2];
  return [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
};
/** Nine spherical harmonic weights of the environment term, least squares over the measured normals. */
const ENV_SH: number[] = (() => {
  const A = Array.from({ length: 81 }, () => 0);
  const r = Array.from({ length: 9 }, () => 0);
  ENV_NORMALS.forEach((n, k) => {
    const b = sh9(n);
    for (let i = 0; i < 9; i++) {
      r[i] += b[i] * ENV_MEASURED[k];
      for (let j = 0; j < 9; j++) A[i * 9 + j] += b[i] * b[j];
    }
  });
  return solveN(A, r, 9);
})();

/** The environment term at a world normal (white rough surface, intensity 1, linear). */
export function envTerm(n: ArrayLike<number>): number {
  const b = sh9(n);
  let s = 0;
  for (let i = 0; i < 9; i++) s += ENV_SH[i] * b[i];
  return Math.max(0, s);
}

/** The look's light as the surface layer models it (every number of the studio's look). */
export interface StudioLight {
  key: number;
  /** Toward the key, model axes, unit. */
  dir: V3;
  top: number;
  ambient: number;
  /** Linear colour of the ambient from below. */
  underside: V3;
  fill: number;
  rim: number;
  environment: number;
  /** The mat lies under the model along it; light from above and ambient follow it. Unit. */
  up: V3;
  /** Every light part times it (the look's exposure, default 1). */
  exposure: number;
}

/** The look statement a sheet takes (`look` of `Studio.sheet`). */
export type LookStatement = Pick<
  LookLight,
  | "key"
  | "dir"
  | "top"
  | "ambient"
  | "fill"
  | "rim"
  | "environment"
  | "up"
  | "exposure"
> & { underside?: string; preset?: LookPreset };

/** A look (the sheet's option, or a stored statement) as the model's numbers; the preset fills the rest. */
export function studioLight(look: Partial<LookStatement> = {}): StudioLight {
  const preset = (look as { preset?: string }).preset;
  const L = {
    ...(preset === "hard_key" ? HARD_KEY : FLAT_STUDIO),
    ...look,
  } as Required<LookStatement>;
  const ug = parseHex(L.underside ?? FLAT_STUDIO.underside).map(toLinear) as V3;
  return {
    key: L.key,
    dir: unit(L.dir),
    top: L.top,
    ambient: L.ambient,
    underside: ug,
    fill: L.fill,
    rim: L.rim,
    environment: L.environment,
    up: unit(look.up ?? [0, 1, 0]),
    exposure: look.exposure ?? 1,
  };
}

/** The picture camera's axes (right, up, forward) in model axes; `world` turns a model normal into the studio's world axes. */
export interface CameraAxes {
  r: V3;
  u: V3;
  f: V3;
  /** Plain views turn the model, so the environment (fixed in the world) turns against it. */
  turned: boolean;
}

export function cameraAxes(cam: PictureCamera): CameraAxes {
  if ("basis" in cam) {
    const B = cam.basis;
    return { r: unit(B.r), u: unit(B.u), f: unit(B.f), turned: false };
  }
  const p = PLANES[cam.view as PlaneName];
  if (!p) throw new Error(`values: view "${cam.view}" is not a plain view`);
  const x = p.xDir as V3,
    n = p.normal as V3;
  const v: V3 = [
    n[1] * x[2] - n[2] * x[1],
    n[2] * x[0] - n[0] * x[2],
    n[0] * x[1] - n[1] * x[0],
  ];
  const r: V3 = cam.mirrored ? [-x[0], -x[1], -x[2]] : x;
  return { r, u: v, f: [-n[0], -n[1], -n[2]], turned: true };
}

/** Fill and rim directions (toward the light, model axes) for a camera: they turn with it. */
export function cameraLights(
  ax: CameraAxes,
  sheetKeyX = -0.55,
): { fill: V3; rim: V3 } {
  // studio.js: fill at (+-0.8, -0.1, 0.45), rim at (0.2, 0.5, -0.8) in camera space (z toward the viewer)
  const sx = sheetKeyX <= 0 ? 0.8 : -0.8;
  const w = (a: number, b: number, c: number): V3 =>
    unit([
      a * ax.r[0] + b * ax.u[0] - c * ax.f[0],
      a * ax.r[1] + b * ax.u[1] - c * ax.f[1],
      a * ax.r[2] + b * ax.u[2] - c * ax.f[2],
    ]);
  return { fill: w(sx, -0.1, 0.45), rim: w(0.2, 0.5, -0.8) };
}

/** Per light part, what reaches a white diffuse surface (linear, light strength 1). */
export interface Parts {
  key: number;
  top: number;
  /** Per channel. */
  ambient: V3;
  fill: number;
  rim: number;
  env: number;
}

export function partsAt(
  n: ArrayLike<number>,
  L: StudioLight,
  cl: { fill: V3; rim: V3 },
  ax: CameraAxes,
  keyVisible: number,
  ao: number,
): Parts {
  const nu = dot(n, L.up);
  const w = 0.5 * (1 + nu);
  const nw: V3 = ax.turned
    ? [dot(n, ax.r), dot(n, ax.u), -dot(n, ax.f)]
    : [n[0], n[1], n[2]];
  return {
    key: (keyVisible * Math.max(0, dot(n, L.dir))) / PI,
    top: Math.max(0, nu) / PI,
    ambient: [0, 1, 2].map(
      (c) => ((w + (1 - w) * L.underside[c]) / PI) * ao,
    ) as V3,
    fill: Math.max(0, dot(n, cl.fill)) / PI,
    rim: Math.max(0, dot(n, cl.rim)) / PI,
    env: envTerm(nw) * ao,
  };
}

/** The paint's own reflection of the environment (4 %), taken from the diffuse share. */
const F0 = 0.04;
/** The light a diffuse albedo multiplies (linear, per channel). */
export const lightOf = (p: Parts, L: StudioLight, c: number) =>
  (L.exposure ?? 1) *
  (L.key * p.key +
    L.top * p.top +
    L.ambient * p.ambient[c] +
    L.fill * p.fill +
    L.rim * p.rim +
    (1 - F0) * L.environment * p.env);
/** The environment's reflection on paint, the same on every colour. */
export const specOf = (p: Parts, L: StudioLight) =>
  (L.exposure ?? 1) * F0 * L.environment * p.env;

/** What the studio shows (linear) for a material on a surface with these light parts. */
export function shade(
  p: Parts,
  L: StudioLight,
  base: V3,
  metallic: number,
): V3 {
  return [0, 1, 2].map((c) => {
    const lin = toLinear(base[c]);
    const f0 = F0 * (1 - metallic) + lin * metallic;
    return (
      lin * (1 - metallic) * lightOf(p, L, c) +
      (L.exposure ?? 1) * f0 * L.environment * p.env
    );
  }) as V3;
}

/** The value a stated colour takes facing a normal in a look (sRGB 0..255 luminance), as the model says. */
export function studioValue(
  colour: string,
  n: V3,
  look: Partial<LookStatement> = {},
  camera: PictureCamera = {
    basis: {
      P: [0, 0, 1],
      r: [1, 0, 0],
      u: [0, 1, 0],
      f: [0, 0, -1],
      F: 1,
      cx: 0,
      cy: 0,
    },
  },
  metallic = 0,
): number {
  const L = studioLight(look);
  const ax = cameraAxes(camera);
  const p = partsAt(unit(n), L, cameraLights(ax), ax, 1, 1);
  return value8(shade(p, L, parseHex(colour), metallic));
}

/**
 * What the studio shows (linear RGB) at a surface point: its normal, colour (sRGB 0..255) and
 * metallic, in a look seen through a camera; the key reaches it or not, its baked occlusion (1 open).
 */
export function studioShade(
  n: V3,
  colour: V3,
  metallic: number,
  look: Partial<LookStatement>,
  camera: PictureCamera,
  keyVisible = 1,
  occlusion = 1,
  occlusionStrength = 0.6,
): V3 {
  const L = studioLight(look);
  const ax = cameraAxes(camera);
  const p = partsAt(
    unit(n),
    L,
    cameraLights(ax),
    ax,
    keyVisible,
    1 + (occlusion - 1) * occlusionStrength,
  );
  return shade(p, L, colour, metallic);
}

// ---------------------------------------------------------------- sampling the picture

export type DirGroup = "up" | "toward" | "away" | "under";
export const DIR_GROUPS: DirGroup[] = ["up", "toward", "away", "under"];

export interface Sample {
  /** Material group. */
  m: number;
  face: number;
  n: V3;
  X: V3;
  ao: number;
  /** Picture colour, linear. */
  p: V3;
  /** Key visible (1) or shaded by another part (0), for the current direction. */
  vis: number;
  w: number;
}

export interface MaterialGroup {
  /** The material's name (a named material, or the assignment id for one written out). */
  name: string;
  /** Assignment ids that put it on the model. */
  ids: string[];
  colour: V3;
  roughness: number;
  metallic: number;
}

function materialGroups(applied: AppliedMaterial[]): {
  groups: MaterialGroup[];
  of: Int32Array;
} {
  const groups: MaterialGroup[] = [];
  const index = new Map<string, number>();
  const of = new Int32Array(applied.length).fill(-1);
  applied.forEach((a, k) => {
    if (!a.regions.length) return;
    const m = a.material;
    const rgb = colourRgb(m.colour);
    const named = a.name && a.name !== "custom" && !a.name.endsWith("*");
    const name = named ? a.name : a.id;
    const key = `${name}|${hexOf(rgb)}|${m.roughness}|${m.metallic}`;
    let g = index.get(key);
    if (g === undefined) {
      g = groups.length;
      index.set(key, g);
      groups.push({
        name,
        ids: [],
        colour: rgb,
        roughness: m.roughness,
        metallic: m.metallic,
      });
    }
    groups[g].ids.push(a.id);
    of[k] = g;
  });
  return { groups, of };
}

/** Strong edges of a picture: Sobel gradient of the largest channel over 24 levels per pixel. */
function strongEdges(
  D: ArrayLike<number>,
  W: number,
  H: number,
  ch: number,
): Uint8Array {
  const out = new Uint8Array(W * H);
  const T = 24 * 8;
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      let best = 0;
      for (let c = 0; c < Math.min(3, ch); c++) {
        const p = (j: number, i: number) => D[((y + j) * W + x + i) * ch + c];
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
        best = Math.max(best, sx * sx + sy * sy);
      }
      if (best >= T * T) out[y * W + x] = 1;
    }
  return out;
}

/** A ray through a picture pixel: origin and unit direction, model axes. */
function pixelRay(cam: PictureCamera, x: number, y: number, far: number) {
  if ("basis" in cam) {
    const B = cam.basis;
    const px = (x - B.cx) / B.F,
      py = -(y - B.cy) / B.F;
    return {
      o: B.P,
      d: unit([
        B.f[0] + B.r[0] * px + B.u[0] * py,
        B.f[1] + B.r[1] * px + B.u[1] * py,
        B.f[2] + B.r[2] * px + B.u[2] * py,
      ]),
    };
  }
  const ax = cameraAxes(cam);
  // along r (r is already turned for a mirrored picture)
  const a = (x - cam.origin_px[0]) * cam.mpp;
  const b = -(y - cam.origin_px[1]) * cam.mpp;
  const o: V3 = [0, 1, 2].map(
    (k) => ax.r[k] * a + ax.u[k] * b - ax.f[k] * far,
  ) as V3;
  return { o, d: ax.f };
}

function readPicture(p: GuidePicture) {
  if (typeof p !== "string") return p;
  return readImage(new Uint8Array(readFileSync(p)));
}

export interface SampleOptions {
  /** Faces turned further than this from the camera are left out, degrees (default 70). */
  grazing?: number;
  /** Most texels sampled (default 30000), spread evenly. */
  samples?: number;
  /** Picture pixels kept from a face's border and from edge lines (default 2). */
  border_px?: number;
  /** Texels darker in the bake's occlusion than this are left out (default 0.7). */
  open?: number;
  /** Seed of the even spread (default 1). */
  seed?: number;
  /**
   * The picture's subject mask (one byte per picture pixel, 128 and over inside), e.g. the look
   * camera's `mask`: samples only inside it, `margin_px` from its border.
   */
  mask?: Uint8Array;
  /** Picture pixels kept from the picture's own strong edges and the mask's border (default 3). */
  margin_px?: number;
  /** A picture channel at or over this is a clipped highlight and left out (default 250). */
  clip?: number;
}

interface Sampled {
  samples: Sample[];
  groups: MaterialGroup[];
  /** Texels left out, by reason. */
  left: {
    marking: number;
    border: number;
    hidden: number;
    outlier: number;
    outside: number;
    edge: number;
    highlight: number;
  };
  /** Per material group: samples used and left out (seen texels only). */
  used: number[];
  rejected: number[];
  /** Time per stage, ms. */
  stages: Record<string, number>;
  picture: { width: number; height: number };
}

/** Samples the picture over each material's plain, open, visible texels away from face borders. */
function samplePicture(
  r: SurfaceResult,
  mesh: RegionMesh,
  picture: GuidePicture,
  cam: PictureCamera,
  bvh: Bvh,
  o: SampleOptions,
): Sampled {
  const img = readPicture(picture);
  const W = img.width,
    H = img.height,
    D = img.data;
  const ch = D.length / (W * H);
  const b = r.bake;
  const maps = r.maps;
  const { groups, of } = materialGroups(maps.materials);
  const S = b.size,
    N = S * S;
  const cosMin = Math.cos(((o.grazing ?? 70) * PI) / 180);
  const open = o.open ?? 0.7;
  const left = {
    marking: 0,
    border: 0,
    hidden: 0,
    outlier: 0,
    outside: 0,
    edge: 0,
    highlight: 0,
  };
  const ts = performance.now();
  const stages: Record<string, number> = {};
  const used = groups.map(() => 0);
  const rejected = groups.map(() => 0);
  // candidates: plain texels of a material (its own colour: no marking, pattern or edge line on them)
  const cand: number[] = [];
  const ax = cameraAxes(cam);
  for (let i = 0; i < N; i++) {
    if (!b.covered[i] || b.face[i] < 0) continue;
    const k = maps.materialOfRegion[b.face[i]];
    if (k < 0 || of[k] < 0) continue;
    if (b.occlusion.length && b.occlusion[i] < open) continue;
    const g = groups[of[k]];
    let off = 0;
    for (let c = 0; c < 3; c++)
      off = Math.max(off, Math.abs(maps.baseColor[i * 4 + c] - g.colour[c]));
    if (off > 16) {
      left.marking++;
      continue;
    }
    const n = [b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]];
    const X: V3 = [
      b.position[i * 3],
      b.position[i * 3 + 1],
      b.position[i * 3 + 2],
    ];
    let toCam: V3;
    if ("basis" in cam)
      toCam = unit([
        cam.basis.P[0] - X[0],
        cam.basis.P[1] - X[1],
        cam.basis.P[2] - X[2],
      ]);
    else toCam = [-ax.f[0], -ax.f[1], -ax.f[2]];
    if (dot(n, toCam) < cosMin) continue;
    const p = projectToPicture(cam, X);
    if (!p || p[0] < 3 || p[1] < 3 || p[0] > W - 4 || p[1] > H - 4) continue;
    cand.push(i);
  }
  // an even spread: a seeded shuffle, then the first ones
  let seed = (o.seed ?? 1) >>> 0 || 1;
  const rnd = () => {
    seed ^= seed << 13;
    seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  };
  for (let k = cand.length - 1; k > 0; k--) {
    const j = Math.floor(rnd() * (k + 1));
    const t = cand[k];
    cand[k] = cand[j];
    cand[j] = t;
  }
  const want = o.samples ?? 30000;
  let lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], mesh.positions[i + a]);
      hi[a] = Math.max(hi[a], mesh.positions[i + a]);
    }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const far = diag * 10 + 1;
  const bpx = o.border_px ?? 2;
  const regionOf = (x: number, y: number) => {
    const ray = pixelRay(cam, x, y, far);
    const h = bvh.firstHit(
      ray.o[0],
      ray.o[1],
      ray.o[2],
      ray.d[0],
      ray.d[1],
      ray.d[2],
      far * 3,
    );
    return h.tri < 0
      ? { reg: -1, s: 0, ray }
      : { reg: mesh.region[h.tri], s: h.s, ray };
  };
  const at = (x: number, y: number, c: number) => {
    // bilinear, pixel centres at +0.5
    const fx = x - 0.5,
      fy = y - 0.5;
    const x0 = Math.max(0, Math.min(W - 1, Math.floor(fx))),
      y0 = Math.max(0, Math.min(H - 1, Math.floor(fy)));
    const x1 = Math.min(W - 1, x0 + 1),
      y1 = Math.min(H - 1, y0 + 1);
    const ax_ = fx - x0,
      ay = fy - y0;
    const cc = Math.min(c, ch - 1);
    return (
      D[(y0 * W + x0) * ch + cc] * (1 - ax_) * (1 - ay) +
      D[(y0 * W + x1) * ch + cc] * ax_ * (1 - ay) +
      D[(y1 * W + x0) * ch + cc] * (1 - ax_) * ay +
      D[(y1 * W + x1) * ch + cc] * ax_ * ay
    );
  };
  stages.candidates = Math.round(performance.now() - ts);
  const margin = o.margin_px ?? 3;
  const clip = o.clip ?? 250;
  // a camera with a basis: one render of the faces through it (triangle and depth per pixel)
  // answers "seen" and "away from the face's border" for every sample (rays otherwise); the
  // picture's own strong edges and the subject mask are distances
  const ids =
    "basis" in cam
      ? triRender(
          { positions: mesh.positions, indices: mesh.triangles },
          cam.basis,
          W,
          H,
        )
      : null;
  const dEdge = ids ? edt(strongEdges(D, W, H, ch), W, H) : null;
  let dMask: Float32Array | null = null;
  if (o.mask) {
    if (o.mask.length !== W * H)
      throw new Error(
        `values: mask of ${o.mask.length} bytes for a picture of ${W} x ${H}; give one byte per picture pixel`,
      );
    const out = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) out[i] = o.mask[i] >= 128 ? 0 : 1;
    dMask = edt(out, W, H);
  }
  stages.render = Math.round(performance.now() - ts) - stages.candidates;
  const regAt = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return -1;
    const t = ids!.tri[y * W + x];
    return t < 0 ? -1 : mesh.region[t];
  };
  const samples: Sample[] = [];
  for (const i of cand) {
    if (samples.length >= want) break;
    const X: V3 = [
      b.position[i * 3],
      b.position[i * 3 + 1],
      b.position[i * 3 + 2],
    ];
    const p = projectToPicture(cam, X)!;
    const face = b.face[i];
    const k = of[maps.materialOfRegion[face]];
    if (ids && "basis" in cam) {
      const B = cam.basis;
      const x = Math.floor(p[0]);
      const y = Math.floor(p[1]);
      const pi = y * W + x;
      const t = ids.tri[pi];
      const z =
        (X[0] - B.P[0]) * B.f[0] +
        (X[1] - B.P[1]) * B.f[1] +
        (X[2] - B.P[2]) * B.f[2];
      if (
        t < 0 ||
        mesh.region[t] !== face ||
        Math.abs(1 / ids.iz[pi] - z) > diag * 0.01
      ) {
        left.hidden++;
        continue;
      }
      // every pixel within border_px shows the same face
      const r = Math.ceil(bpx);
      let inside = true;
      for (let dy = -r; dy <= r && inside; dy++)
        for (let dx = -r; dx <= r; dx++)
          if (
            dx * dx + dy * dy <= bpx * bpx + 0.5 &&
            regAt(x + dx, y + dy) !== face
          ) {
            inside = false;
            break;
          }
      if (!inside) {
        left.border++;
        rejected[k]++;
        continue;
      }
      if (dMask && dMask[pi] < margin) {
        left.outside++;
        rejected[k]++;
        continue;
      }
      if (dEdge && dEdge[pi] < margin) {
        left.edge++;
        rejected[k]++;
        continue;
      }
    } else {
      // seen: the ray through its pixel reaches this face at this point
      const c0 = regionOf(p[0], p[1]);
      const dist =
        "basis" in cam
          ? Math.hypot(
              X[0] - c0.ray.o[0],
              X[1] - c0.ray.o[1],
              X[2] - c0.ray.o[2],
            )
          : dot(
              [X[0] - c0.ray.o[0], X[1] - c0.ray.o[1], X[2] - c0.ray.o[2]],
              c0.ray.d,
            );
      if (c0.reg !== face || Math.abs(c0.s - dist) > diag * 0.01) {
        left.hidden++;
        continue;
      }
      // away from the face's border (and the edge lines along it) by border_px every way
      let inside = true;
      for (const [dx, dy] of [
        [bpx, 0],
        [-bpx, 0],
        [0, bpx],
        [0, -bpx],
        [bpx * 0.7, bpx * 0.7],
        [-bpx * 0.7, -bpx * 0.7],
        [bpx * 0.7, -bpx * 0.7],
        [-bpx * 0.7, bpx * 0.7],
      ]) {
        if (regionOf(p[0] + dx, p[1] + dy).reg !== face) {
          inside = false;
          break;
        }
      }
      if (!inside) {
        left.border++;
        rejected[k]++;
        continue;
      }
    }
    const rgb = [at(p[0], p[1], 0), at(p[0], p[1], 1), at(p[0], p[1], 2)];
    if (Math.max(rgb[0], rgb[1], rgb[2]) >= clip) {
      left.highlight++;
      rejected[k]++;
      continue;
    }
    samples.push({
      m: k,
      face,
      n: unit([b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]]),
      X,
      ao: b.occlusion.length ? b.occlusion[i] : 1,
      p: [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])],
      vis: 1,
      w: 1,
    });
  }
  stages.sample =
    Math.round(performance.now() - ts) - stages.candidates - stages.render;
  // outliers (markings and lines in the picture, glints): per material and face, values far from
  // the face's median are left out
  const byFace = new Map<number, Sample[]>();
  for (const s of samples) {
    const key = s.m * 1e6 + s.face;
    if (!byFace.has(key)) byFace.set(key, []);
    byFace.get(key)!.push(s);
  }
  for (const list of byFace.values()) {
    if (list.length < 6) continue;
    const v = list.map((s) => value8(s.p));
    const sorted = [...v].sort((a, c) => a - c);
    const med = sorted[sorted.length >> 1];
    const dev = v.map((x) => Math.abs(x - med)).sort((a, c) => a - c);
    const mad = dev[dev.length >> 1] * 1.4826;
    const lim = Math.max(10, 3 * mad);
    list.forEach((s, j) => {
      if (Math.abs(v[j] - med) > lim) {
        s.w = 0;
        left.outlier++;
        rejected[s.m]++;
      }
    });
  }
  const kept = samples.filter((s) => s.w > 0);
  for (const s of kept) used[s.m]++;
  return {
    samples: kept,
    groups,
    left,
    used,
    rejected,
    stages,
    picture: { width: W, height: H },
  };
}

// ---------------------------------------------------------------- the solve

/** Which parts of the light the solve may change. */
export type LightPart = "dir" | "key" | "top" | "ambient" | "fill";

export interface ValuesOptions extends SampleOptions, ColoursOptions {
  /** The look picture: a file or RGBA. */
  picture: GuidePicture;
  /** Its camera (a fitted perspective basis, or a plain view with its scale). */
  camera: PictureCamera;
  /** The look now (default the stored `doc.surface.look`, else the flat studio). */
  look?: Partial<LookStatement>;
  /**
   * Parts of the light to solve (default dir, top, ambient, fill; the key strength sets the scale),
   * or "colours": the light stays as stated (or with a stated key direction, `look.dir`) and each
   * material gets the base colour that makes our studio show the picture's values (colours.ts).
   */
  solve?: LightPart[] | "colours";
  /** When the light fit explains under `least`, take the colours route instead (default true). */
  fallback?: boolean;
  /** A material whose true colour is known: it sets the light's strength (then the key is solved too). */
  anchor?: { material: string; colour: string };
  /** The baked occlusion's strength on the indirect light, as the sheet's texture.occlusion (default 0.6). */
  occlusion?: number;
  /** Faces of one material whose picture value differs from the fit by more than this (0..255) are named (default 14). */
  step?: number;
  /** `apply` writes only when the fit explains at least this share of the picture's value change (default 0.5). */
  least?: number;
  /** The sheet's own key light x (its fill comes from the other side), default the studio's (-0.55). */
  sheetKeyX?: number;
  /** Write the result as statements (base colours into the assignments, the light into `surface.look`). */
  apply?: boolean;
}

export interface GroupValue {
  group: DirGroup;
  /** Samples in this group. */
  texels: number;
  /** The picture: sRGB luminance 0..255 and colour (medians). */
  picture: number;
  pictureColour: string;
  /** What our studio gives now (the stated colour and the look now). */
  ours: number;
  /** What it gives with the solved light and base colour. */
  fit: number;
}

export interface MaterialValues {
  name: string;
  ids: string[];
  texels: number;
  /** Stated now. */
  colour: string;
  roughness: number;
  metallic: number;
  /** Proposed: base colour, roughness class and its numbers. */
  base: string;
  class: "matte" | "satin" | "gloss";
  roughnessNew: number;
  metallicNew: number;
  groups: GroupValue[];
  /** The share of this material's value change between faces the light explains. */
  explained: number;
  /** Faces whose picture value is off the fit by more than the step: [face, picture, fit]. */
  off: [string, number, number][];
  /** Seen samples used, and left out (face borders, mask, picture edges, highlights, outliers). */
  used: number;
  rejected: number;
}

export interface ValuesResult {
  /** "light": the light and colours solved together; "colours": the light kept, colours only. */
  route: "light" | "colours";
  /** The colours route's numbers (tint, contrast, steps), when it ran. */
  colours?: ColoursResult;
  /** The solved look (the statement written with apply). */
  look: LookStatement & { underside: string };
  /** Key elevation over the mat, degrees, and the shadow length per unit of height it gives. */
  elevation: number;
  /** How far, degrees, a direction may move with the fit as good (within 2 %): the faces seen do not fix it closer. */
  dirSpread: number;
  shadowLength: number;
  materials: MaterialValues[];
  /** What it could not explain, in words. */
  unexplained: string[];
  /** Share of the value change over all samples the light and colours explain. */
  explained: number;
  samples: number;
  text: string;
  /** With apply: the document with the statements written. */
  doc?: AssetDoc;
  ms: number;
}

const ROUGH: Record<MaterialValues["class"], number> = {
  matte: 0.85,
  satin: 0.55,
  gloss: 0.3,
};

interface Fit {
  L: StudioLight;
  /** Linear diffuse albedo per group. */
  a: V3[];
  err: number;
}

/**
 * One direction: alternately the albedos (each material's least squares colour under the light)
 * and the free light strengths (linear least squares, none below 0), ten rounds.
 */
function fitAt(
  ss: Sample[],
  parts: Parts[],
  ng: number,
  L0: StudioLight,
  free: Set<LightPart>,
  rounds: number,
  anchor: { g: number; lin: V3 } | null,
): Fit {
  const L: StudioLight = { ...L0 };
  const a: V3[] = Array.from({ length: ng }, () => [0.2, 0.2, 0.2] as V3);
  const names: ("key" | "top" | "ambient" | "fill")[] = (
    ["key", "top", "ambient", "fill"] as const
  ).filter((k) => free.has(k));
  const E = new Float64Array(ss.length * 3);
  const light = () => {
    for (let i = 0; i < ss.length; i++)
      for (let c = 0; c < 3; c++) E[i * 3 + c] = lightOf(parts[i], L, c);
  };
  let err = 0;
  for (let round = 0; round < rounds; round++) {
    light();
    // albedos
    const num = Array.from({ length: ng }, () => [0, 0, 0]);
    const den = Array.from({ length: ng }, () => [0, 0, 0]);
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i];
      for (let c = 0; c < 3; c++) {
        num[s.m][c] += s.w * (s.p[c] - specOf(parts[i], L)) * E[i * 3 + c];
        den[s.m][c] += s.w * E[i * 3 + c] * E[i * 3 + c];
      }
    }
    for (let g = 0; g < ng; g++)
      for (let c = 0; c < 3; c++)
        a[g][c] = den[g][c] > 0 ? Math.min(1, num[g][c] / den[g][c]) : 0;
    if (anchor) {
      // the anchor's known colour sets the scale: every light up or down by the same factor
      const k = lumLin(a[anchor.g]) / Math.max(1e-6, lumLin(anchor.lin));
      if (k > 0) {
        for (const g of a)
          for (let c = 0; c < 3; c++) g[c] = Math.min(1, g[c] / k);
        L.key *= k;
        L.top *= k;
        L.ambient *= k;
        L.fill *= k;
        L.rim *= k;
        L.environment *= k;
        light();
      }
    }
    if (!names.length) continue;
    // the free strengths: p - a (fixed parts) = sum_j s_j a B_j
    const solveFree = (use: typeof names) => {
      const m = use.length;
      const A = Array.from({ length: m * m }, () => 0);
      const rhs = Array.from({ length: m }, () => 0);
      for (let i = 0; i < ss.length; i++) {
        const s = ss[i],
          P = parts[i];
        for (let c = 0; c < 3; c++) {
          const al = a[s.m][c];
          let fixed = lightOf(P, L, c);
          const B = use.map((k) => (k === "ambient" ? P.ambient[c] : P[k]));
          use.forEach((k, j) => (fixed -= L[k] * B[j]));
          const y = s.p[c] - specOf(P, L) - al * fixed;
          for (let j = 0; j < m; j++) {
            rhs[j] += s.w * al * B[j] * y;
            for (let q = 0; q < m; q++)
              A[j * m + q] += s.w * al * al * B[j] * B[q];
          }
        }
      }
      for (let j = 0; j < m; j++) A[j * m + j] += 1e-9;
      return solveN(A, rhs, m);
    };
    let use = [...names];
    for (let tries = 0; tries < 4 && use.length; tries++) {
      const x = solveFree(use);
      const neg = use.filter((_, j) => !(x[j] >= 0));
      if (!neg.length) {
        use.forEach((k, j) => (L[k] = Math.min(6, x[j])));
        break;
      }
      for (const k of neg) L[k] = 0;
      use = use.filter((k) => !neg.includes(k));
    }
  }
  light();
  err = 0;
  for (let i = 0; i < ss.length; i++) {
    const s = ss[i];
    for (let c = 0; c < 3; c++) {
      const e = s.p[c] - specOf(parts[i], L) - a[s.m][c] * E[i * 3 + c];
      err += s.w * e * e;
    }
  }
  return { L, a, err };
}

const dirOf = (up: V3, az: number, el: number): V3 => {
  // a frame round up: e1, e2 across it
  const t: V3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = unit([
    t[1] * up[2] - t[2] * up[1],
    t[2] * up[0] - t[0] * up[2],
    t[0] * up[1] - t[1] * up[0],
  ]);
  const e2: V3 = [
    up[1] * e1[2] - up[2] * e1[1],
    up[2] * e1[0] - up[0] * e1[2],
    up[0] * e1[1] - up[1] * e1[0],
  ];
  const ce = Math.cos(el),
    se = Math.sin(el);
  return unit(
    [0, 1, 2].map(
      (k) => up[k] * se + ce * (Math.cos(az) * e1[k] + Math.sin(az) * e2[k]),
    ) as V3,
  );
};
const azElOf = (up: V3, d: V3): [number, number] => {
  const t: V3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = unit([
    t[1] * up[2] - t[2] * up[1],
    t[2] * up[0] - t[0] * up[2],
    t[0] * up[1] - t[1] * up[0],
  ]);
  const e2: V3 = [
    up[1] * e1[2] - up[2] * e1[1],
    up[2] * e1[0] - up[0] * e1[2],
    up[0] * e1[1] - up[1] * e1[0],
  ];
  return [
    Math.atan2(dot(d, e2), dot(d, e1)),
    Math.asin(Math.max(-1, Math.min(1, dot(d, up)))),
  ];
};

/** The group of a normal: up, under, or a side toward or away from the key (across the up axis). */
export function dirGroup(n: ArrayLike<number>, up: V3, key: V3): DirGroup {
  const nu = dot(n, up);
  if (nu >= 0.6) return "up";
  if (nu <= -0.6) return "under";
  const kh = [0, 1, 2].map((k) => key[k] - up[k] * dot(key, up));
  return dot(n, kh) >= 0 ? "toward" : "away";
}

/**
 * Values and light from a look picture. Samples the picture over each material's visible faces,
 * solves the studio's light once for all materials and then each base colour, and replies per
 * material: the picture's value and colour per direction group, ours now, ours after, the base
 * colour, roughness class and light that bring ours to the picture. With `apply` the document gets
 * them as statements.
 */
export function valuesFromLook(
  doc: AssetDoc,
  mesh: RegionMesh,
  r: SurfaceResult,
  opts: ValuesOptions,
): ValuesResult {
  const t0 = performance.now();
  const stored = (surfaceOf(doc) as { look?: Partial<LookStatement> }).look;
  const lookNow = { ...(stored ?? {}), ...(opts.look ?? {}) };
  const Lnow = studioLight(lookNow);
  const bvh = new Bvh(mesh.positions, mesh.triangles);
  let sp = samplePicture(r, mesh, opts.picture, opts.camera, bvh, opts);
  // a picture with strong edges everywhere (noise, a fine pattern) leaves nothing away from them:
  // sampled again without the edge and mask margin, and said
  let edgesDropped = false;
  if (sp.samples.length < 50 && sp.left.edge > 0) {
    sp = samplePicture(r, mesh, opts.picture, opts.camera, bvh, {
      ...opts,
      margin_px: 0,
    });
    edgesDropped = true;
  }
  const { samples, groups } = sp;
  const stages: Record<string, number> = {
    sampling: Math.round(performance.now() - t0),
  };
  const ng = groups.length;
  if (samples.length < 50)
    throw new Error(
      `values: ${samples.length} texels of the materials are seen plainly in the picture; 50 or more are needed (check the camera; ${sp.left.hidden} hidden, ${sp.left.border} at face borders, ${sp.left.marking} under markings)`,
    );
  const ax = cameraAxes(opts.camera);
  const cl = cameraLights(ax, opts.sheetKeyX);
  const aoI = opts.occlusion ?? 0.6;
  const aoOf = (s: Sample) => 1 + (s.ao - 1) * aoI;
  const free = new Set<LightPart>(
    Array.isArray(opts.solve) ? opts.solve : ["dir", "top", "ambient", "fill"],
  );
  let anchor: { g: number; lin: V3 } | null = null;
  if (opts.anchor) {
    const g = groups.findIndex(
      (x) =>
        x.name === opts.anchor!.material ||
        x.ids.includes(opts.anchor!.material),
    );
    if (g < 0)
      throw new Error(
        `values: anchor material "${opts.anchor.material}" is not on the model; materials: ${groups.map((x) => x.name).join(", ")}`,
      );
    anchor = { g, lin: parseHex(opts.anchor.colour).map(toLinear) as V3 };
    free.add("key");
  }
  const vis = (ss: Sample[], d: V3) => {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < mesh.positions.length; i++) {
      lo = Math.min(lo, mesh.positions[i]);
      hi = Math.max(hi, mesh.positions[i]);
    }
    const eps = (hi - lo) * 2e-4,
      far = (hi - lo) * 4;
    for (const s of ss) {
      if (dot(s.n, d) <= 0) {
        s.vis = 0;
        continue;
      }
      s.vis = bvh.anyHit(
        s.X[0] + s.n[0] * eps,
        s.X[1] + s.n[1] * eps,
        s.X[2] + s.n[2] * eps,
        d[0],
        d[1],
        d[2],
        far,
      )
        ? 0
        : 1;
    }
  };
  const partsFor = (ss: Sample[], L: StudioLight) =>
    ss.map((s) => partsAt(s.n, L, cl, ax, s.vis, aoOf(s)));
  const least = opts.least ?? 0.5;
  // ---- the colours route: the light as stated, one base colour per material
  const byColours = (why: string): ValuesResult & { refused?: string } => {
    const tc = performance.now();
    for (const s of samples) s.w = 1;
    vis(samples, Lnow.dir);
    const C = coloursRoute({
      samples,
      groups,
      L: Lnow,
      parts: partsFor(samples, Lnow),
      faceNames: r.bake.faceNames,
      used: sp.used,
      rejected: sp.rejected,
      step: opts.step ?? 14,
      opts,
    });
    const write = !!opts.apply && !C.refused;
    const status = write
      ? `; WRITTEN as statements (the assignments' base colours, metallic 0; surface.look ${C.hardKey?.used ? "the hard key look" : "at this contrast"})`
      : C.refused
        ? `; NOT written: ${C.refused}`
        : "; apply: true writes them";
    const head = `values from the look picture by COLOURS ONLY (${why}): ${C.hardKey?.used ? `the HARD KEY look proposed and used (key ${C.look.key} toward [${(C.look.dir ?? []).join(", ")}], ambient ${C.look.ambient}, environment ${C.look.environment}, exposure ${C.look.exposure}; steps ${C.stepError.now} -> ${C.stepError.used} levels rms)` : `the light kept as stated, key toward [${(C.look.dir ?? []).join(", ")}], contrast ${C.contrast}`}; each material's base colour set so our studio shows the picture's median value per direction group${status}`;
    const all = {
      ...sp.stages,
      ...stages,
      colours: Math.round(performance.now() - tc),
    };
    const text = [
      head,
      `left out: ${sp.left.marking} texels under markings, ${sp.left.hidden} hidden; of those seen ${sp.left.border} at face borders, ${sp.left.outside} outside the subject mask or near its border, ${sp.left.edge} near the picture's own strong edges, ${sp.left.highlight} clipped highlights, ${sp.left.outlier} cast shadows, highlights and markings in the picture`,
      ...C.lines,
      `our render explains ${Math.round(C.explained * 100)} % of the picture's value change over ${samples.length} samples; time ${Object.entries(
        all,
      )
        .map(([k, v]) => `${k} ${(v / 1000).toFixed(1)} s`)
        .join(", ")}`,
    ].join("\n");
    let out: AssetDoc | undefined;
    if (write) out = applyValues(doc, C.materials, C.look).doc;
    const [, elR] = azElOf(Lnow.up, Lnow.dir);
    const unexplained = C.materials
      .filter((m) => m.off.length)
      .map(
        (m) =>
          `${m.name}: ${m.off.length} face${m.off.length === 1 ? "" : "s"} off the fit by more than ${opts.step ?? 14} (${m.off
            .slice(0, 3)
            .map(([f, a, b]) => `${f} picture ${a}, fit ${b}`)
            .join(
              "; ",
            )}): probably two materials, or a gradient, or light our studio does not give`,
      );
    return {
      route: "colours",
      colours: C,
      look: C.look,
      elevation: (elR * 180) / PI,
      dirSpread: 0,
      shadowLength: 1 / Math.max(1e-3, Math.tan(elR)),
      materials: C.materials,
      unexplained,
      explained: C.explained,
      samples: samples.length,
      text,
      doc: out,
      ms: performance.now() - t0,
      refused: C.refused,
    };
  };
  if (opts.solve === "colours") return byColours('asked: solve "colours"');
  // ---- the direction: a coarse search without cast shadows on a few thousand samples, then
  // the best three refined with the key's cast shadows on all of them
  const up = Lnow.up;
  const few = samples.filter(
    (_, i) => i % Math.max(1, Math.floor(samples.length / 4000)) === 0,
  );
  let best: { az: number; el: number; err: number }[] = [];
  if (free.has("dir")) {
    for (const s of few) s.vis = 1;
    for (let el = 10; el <= 85; el += 7.5)
      for (let az = 0; az < 360; az += 15) {
        const d = dirOf(up, (az * PI) / 180, (el * PI) / 180);
        const L = { ...Lnow, dir: d };
        const f = fitAt(few, partsFor(few, L), ng, L, free, 6, anchor);
        best.push({ az: (az * PI) / 180, el: (el * PI) / 180, err: f.err });
      }
    best.sort((a, b) => a.err - b.err);
    // keep three that are apart
    const kept: typeof best = [];
    for (const c of best) {
      if (kept.length >= 3) break;
      if (
        kept.every(
          (k) =>
            Math.acos(
              Math.min(1, dot(dirOf(up, k.az, k.el), dirOf(up, c.az, c.el))),
            ) > 0.35,
        )
      )
        kept.push(c);
    }
    best = kept;
  } else {
    const [az, el] = azElOf(up, Lnow.dir);
    best = [{ az, el, err: 0 }];
  }
  let fit: Fit | null = null;
  let dirBest: V3 = Lnow.dir;
  // the direction search on at most 10000 samples (each try casts a shadow ray per sample); the
  // final fit on all of them
  const searchSet =
    samples.length > 10000
      ? samples.filter((_, i) => i % Math.ceil(samples.length / 10000) === 0)
      : samples;
  const evalDir = (az: number, el: number, set: Sample[] = searchSet) => {
    const d = dirOf(up, az, el);
    vis(set, d);
    const L = { ...Lnow, dir: d };
    return {
      d,
      f: fitAt(set, partsFor(set, L), ng, L, free, 10, anchor),
    };
  };
  // every direction tried with its error, for how well the direction is fixed
  const tried: { d: V3; err: number }[] = [];
  const refine = (az0: number, el0: number, steps: number[]) => {
    let az = az0,
      el = el0;
    let cur = evalDir(az, el);
    tried.push({ d: cur.d, err: cur.f.err });
    if (free.has("dir"))
      for (const step of steps.map((x) => (x * PI) / 180)) {
        let moved = true;
        for (let guard = 0; moved && guard < 12; guard++) {
          moved = false;
          for (const [da, de] of [
            [step, 0],
            [-step, 0],
            [0, step],
            [0, -step],
          ]) {
            const ne = Math.min(
              (89 * PI) / 180,
              Math.max((3 * PI) / 180, el + de),
            );
            const na = az + da / Math.max(0.2, Math.cos(el));
            const t = evalDir(na, ne);
            tried.push({ d: t.d, err: t.f.err });
            if (t.f.err < cur.f.err - 1e-12) {
              cur = t;
              az = na;
              el = ne;
              moved = true;
            }
          }
        }
      }
    return { ...cur, az, el };
  };
  let at = { az: 0, el: 0 };
  for (const start of best) {
    const cur = refine(start.az, start.el, [6, 3, 1.5, 0.75]);
    if (!fit || cur.f.err < fit.err) {
      fit = cur.f;
      dirBest = cur.d;
      at = { az: cur.az, el: cur.el };
    }
  }
  // faces of one material that disagree with the rest (a second material, a gradient, a marking
  // over a whole face) are left out of the fit, so the majority of its faces sets its colour and
  // the light; then again, until the faces left out stay the same
  let flagged = "";
  for (let pass = 0; pass < 3; pass++) {
    vis(samples, dirBest);
    const P = partsFor(samples, fit!.L);
    const byFace = new Map<number, { m: number; q: number[] }>();
    samples.forEach((s, i) => {
      const pred = shade(P[i], fit!.L, fit!.a[s.m].map(toSrgb) as V3, 0);
      const q = lumLin(s.p) / Math.max(1e-5, lumLin(pred));
      if (!byFace.has(s.face)) byFace.set(s.face, { m: s.m, q: [] });
      byFace.get(s.face)!.q.push(q);
    });
    const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
    const faceQ = new Map<number, number>();
    for (const [f, v] of byFace) if (v.q.length >= 12) faceQ.set(f, med(v.q));
    const low = new Set<number>();
    for (let m = 0; m < ng; m++) {
      const fs = [...byFace].filter(([f, v]) => v.m === m && faceQ.has(f));
      if (fs.length < 3) continue;
      // the median of the faces' ratios: each face one vote, however large it is
      const qm = med(fs.map(([f]) => faceQ.get(f)!));
      for (const [f] of fs)
        if (Math.abs(Math.log(faceQ.get(f)! / qm)) > Math.log(1.15)) low.add(f);
    }
    const key = [...low].sort((a, b) => a - b).join(",");
    if (key === flagged) break;
    flagged = key;
    for (const s of samples) s.w = low.has(s.face) ? 0 : 1;
    const cur = refine(at.az, at.el, [3, 1.5, 0.75]);
    fit = cur.f;
    dirBest = cur.d;
    at = { az: cur.az, el: cur.el };
  }
  stages.direction = Math.round(performance.now() - t0 - stages.sampling);
  // the final fit on all samples, then robust: two rounds with each sample weighted down by its
  // residual (1 / (1 + (r / 12 %)^2), r the log ratio of picture to fit), so a coloured bounce from
  // the backdrop, a highlight or a shadow the light does not explain pulls little
  const base = samples.map((s) => s.w);
  fit = evalDir(at.az, at.el, samples).f;
  for (let round = 0; round < 2; round++) {
    const P = partsFor(samples, fit.L);
    samples.forEach((s, i) => {
      const pred = shade(P[i], fit!.L, fit!.a[s.m].map(toSrgb) as V3, 0);
      const r = Math.log(
        Math.max(1e-5, lumLin(s.p)) / Math.max(1e-5, lumLin(pred)),
      );
      s.w = base[i] / (1 + (r / 0.12) ** 2);
    });
    fit = evalDir(at.az, at.el, samples).f;
  }
  let down = 0;
  for (const s of samples) if (s.w < 0.5) down++;
  stages.fit = Math.round(
    performance.now() - t0 - stages.sampling - stages.direction,
  );
  vis(samples, dirBest);
  const F = fit!;
  // how well the direction is fixed: the farthest tried direction whose error is within 2 % of the best
  let spread = 0;
  // (the tries ran on the search set: compared with the best of them)
  const bestTried = Math.min(...tried.map((t) => t.err));
  for (const t of tried)
    if (t.err <= bestTried * 1.02 + 1e-12)
      spread = Math.max(
        spread,
        (Math.acos(Math.min(1, dot(t.d, dirBest))) * 180) / PI,
      );
  const Lfit = F.L;
  // ---- per material: values per direction group, picture, ours now, ours after
  const partsNow = partsFor(samples, { ...Lnow });
  const partsFit = partsFor(samples, Lfit);
  const proposals: { base: V3; metallic: number }[] = groups.map((_g, k) => {
    // base = albedo (diffuse) with metallic 0: the picture's faces step by direction like paint
    const a = F.a[k];
    return { base: a.map(toSrgb) as V3, metallic: 0 };
  });
  const faceNames = r.bake.faceNames;
  const step = opts.step ?? 14;
  let sse = 0,
    sst = 0;
  const materials: MaterialValues[] = groups.map((g, k) => {
    const mine = samples
      .map((s, i) => [s, i] as const)
      .filter(([s]) => s.m === k);
    const per = new Map<
      DirGroup,
      { pic: number[]; col: number[][]; ours: number[]; fit: number[] }
    >();
    const ratios: number[] = [];
    const faces = new Map<number, { pic: number[]; fit: number[] }>();
    let mse = 0,
      mst = 0;
    const meanP =
      mine.reduce((s, [x]) => s + value8(x.p), 0) / Math.max(1, mine.length);
    for (const [s, i] of mine) {
      const grp = dirGroup(s.n, up, Lfit.dir);
      if (!per.has(grp)) per.set(grp, { pic: [], col: [], ours: [], fit: [] });
      const e = per.get(grp)!;
      const pv = value8(s.p);
      e.pic.push(pv);
      e.col.push(s.p.map(toSrgb));
      e.ours.push(value8(shade(partsNow[i], Lnow, g.colour, g.metallic)));
      const fv = value8(shade(partsFit[i], Lfit, proposals[k].base, 0));
      e.fit.push(fv);
      ratios.push(lumLin(s.p) / Math.max(1e-4, toLinear(fv)));
      if (!faces.has(s.face)) faces.set(s.face, { pic: [], fit: [] });
      faces.get(s.face)!.pic.push(pv);
      faces.get(s.face)!.fit.push(fv);
      mse += (pv - fv) ** 2;
      mst += (pv - meanP) ** 2;
    }
    sse += mse;
    sst += mst;
    const med = (v: number[]) => {
      const s = [...v].sort((a, b) => a - b);
      return s.length ? s[s.length >> 1] : 0;
    };
    const groupsOut: GroupValue[] = DIR_GROUPS.filter((d) => per.has(d)).map(
      (d) => {
        const e = per.get(d)!;
        return {
          group: d,
          texels: e.pic.length,
          picture: Math.round(med(e.pic)),
          pictureColour: hexOf(
            [0, 1, 2].map((c) => med(e.col.map((x) => x[c]))),
          ),
          ours: Math.round(med(e.ours)),
          fit: Math.round(med(e.fit)),
        };
      },
    );
    // the finish: how far the brightest rise over the fit (highlights the diffuse light does not give)
    ratios.sort((a, b) => a - b);
    const q = (t: number) =>
      ratios[
        Math.min(ratios.length - 1, Math.floor(t * (ratios.length - 1)))
      ] ?? 1;
    const rise = q(0.95) / Math.max(1e-4, q(0.5)) - 1;
    const cls: MaterialValues["class"] =
      rise < 0.15 ? "matte" : rise < 0.5 ? "satin" : "gloss";
    const off: [string, number, number][] = [];
    for (const [f, v] of faces) {
      if (v.pic.length < 12) continue;
      const a = med(v.pic),
        b = med(v.fit);
      if (Math.abs(a - b) > step)
        off.push([faceNames[f], Math.round(a), Math.round(b)]);
    }
    off.sort((x, y) => Math.abs(y[1] - y[2]) - Math.abs(x[1] - x[2]));
    return {
      name: g.name,
      ids: g.ids,
      texels: mine.length,
      colour: hexOf(g.colour),
      roughness: g.roughness,
      metallic: g.metallic,
      base: hexOf(proposals[k].base),
      class: cls,
      roughnessNew: ROUGH[cls],
      metallicNew: proposals[k].metallic,
      groups: groupsOut,
      explained: mst > 0 ? Math.max(0, 1 - mse / mst) : 1,
      off,
      used: sp.used[k],
      rejected: sp.rejected[k],
    };
  });
  const [, elRad] = azElOf(up, Lfit.dir);
  const elevation = (elRad * 180) / PI;
  const shadowLength = 1 / Math.max(1e-3, Math.tan(elRad));
  const r3 = (v: number) => +v.toFixed(3);
  const look: ValuesResult["look"] = {
    dir: Lfit.dir.map(r3) as V3,
    key: r3(Lfit.key),
    top: r3(Lfit.top),
    ambient: r3(Lfit.ambient),
    fill: r3(Lfit.fill),
    rim: r3(Lfit.rim),
    environment: r3(Lfit.environment),
    up: Lnow.up.map(r3) as V3,
    underside: hexOf(Lnow.underside.map(toSrgb)),
  };
  const unexplained: string[] = [];
  for (const m of materials) {
    if (m.texels < 30)
      unexplained.push(
        `${m.name}: only ${m.texels} texels seen plainly; its colour is a guess`,
      );
    if (m.off.length)
      unexplained.push(
        `${m.name}: ${m.off.length} face${m.off.length === 1 ? "" : "s"} off the fit by more than ${step} (${m.off
          .slice(0, 3)
          .map(([f, a, b]) => `${f} picture ${a}, fit ${b}`)
          .join("; ")}): probably two materials, or a gradient`,
      );
  }
  for (const g of groups)
    if (!materials.some((m) => m.name === g.name && m.texels > 0))
      unexplained.push(`${g.name}: not seen in the picture`);
  const explained = sst > 0 ? Math.max(0, 1 - sse / sst) : 1;
  if (spread > 8)
    unexplained.push(
      `the key's direction: directions up to ${spread.toFixed(0)} degrees apart fit as well (the faces seen do not fix it; a picture with more faces turned to the light, or cast shadows, would)`,
    );
  // a light that explains little of the picture is not written: the camera probably does not
  // match it (its samples fall on another surface), or the picture is not lit like our studio
  const write = !!opts.apply && explained >= least;
  const status = write
    ? "; WRITTEN as statements (surface.look and the assignments)"
    : opts.apply
      ? `; NOT written: the fit explains ${Math.round(explained * 100)} %, under ${Math.round(least * 100)} % (check the picture's camera: its samples may fall on another surface, or the picture is not lit like the studio)`
      : "; apply: true writes them";
  let text = valuesText(
    materials,
    look,
    elevation,
    shadowLength,
    explained,
    unexplained,
    sp,
    samples.length,
    status,
    spread,
    { down, stages: { ...sp.stages, ...stages }, edgesDropped },
  );
  if (explained < least && opts.fallback !== false) {
    const c = byColours(
      `the light fit explains ${Math.round(explained * 100)} %, under ${Math.round(least * 100)} %, so the picture is not lit like the studio`,
    );
    if (!c.refused) return c;
    text += `\ncolours route tried as the fallback and refused: ${c.refused}`;
  }
  let out: AssetDoc | undefined;
  if (write) out = applyValues(doc, materials, look).doc;
  return {
    route: "light",
    look,
    elevation,
    dirSpread: +spread.toFixed(1),
    shadowLength,
    materials,
    unexplained,
    explained,
    samples: samples.length,
    text,
    doc: out,
    ms: performance.now() - t0,
  };
}

function valuesText(
  materials: MaterialValues[],
  look: ValuesResult["look"],
  elevation: number,
  shadowLength: number,
  explained: number,
  unexplained: string[],
  sp: Sampled,
  n: number,
  status: string,
  spread: number,
  extra: {
    down: number;
    stages: Record<string, number>;
    edgesDropped: boolean;
  },
): string {
  const lines: string[] = [];
  lines.push(
    `values from the look picture: light key toward [${(look.dir ?? []).join(", ")}] (${elevation.toFixed(0)} degrees over the mat, good to ${Math.max(1, spread).toFixed(0)} degrees, shadow ${shadowLength.toFixed(2)} x the height), key ${look.key}, from above ${look.top}, ambient ${look.ambient}, fill ${look.fill}; explains ${Math.round(explained * 100)} % of the value change over ${n} texels${status}`,
  );
  lines.push(
    `left out: ${sp.left.marking} texels under markings, ${sp.left.hidden} hidden; of those seen ${sp.left.border} at face borders, ${sp.left.outside} outside the subject mask or near its border, ${sp.left.edge} near the picture's own strong edges, ${sp.left.highlight} clipped highlights, ${sp.left.outlier} cast shadows, highlights and markings in the picture (over 3 MAD, at least 10 levels, from their face's median)${extra.edgesDropped ? "; the picture has strong edges almost everywhere, so samples near them were kept (margin 0)" : ""}`,
  );
  lines.push(
    `robust: colours and light by least squares with each sample weighted down by its residual (two rounds; ${extra.down} of ${n} samples under half weight), so a coloured bounce or a light unlike the studio pulls little; time ${Object.entries(
      extra.stages,
    )
      .map(([k, v]) => `${k} ${(v / 1000).toFixed(1)} s`)
      .join(", ")}`,
  );
  lines.push(
    "material | base colour now -> proposed (class) | per group: picture / ours now / ours after (0..255), picture colour",
  );
  for (const [mi, m] of materials.entries()) {
    const g = m.groups
      .map(
        (x) =>
          `${x.group} ${x.picture} / ${x.ours} / ${x.fit} ${x.pictureColour}`,
      )
      .join("; ");
    lines.push(
      `${m.name} | ${m.colour} (rough ${m.roughness}, metal ${m.metallic}) -> ${m.base} (${m.class}: rough ${m.roughnessNew}, metal ${m.metallicNew}) | ${g} | ${m.texels} texels (${sp.used[mi]} used, ${sp.rejected[mi]} left out), light explains ${Math.round(m.explained * 100)} %`,
    );
  }
  if (unexplained.length)
    lines.push(`not explained: ${unexplained.join("; ")}`);
  else lines.push("not explained: nothing over the step");
  return lines.join("\n");
}

/** Writes the result: base colours, roughness and metallic into every assignment of each material, the light into `surface.look`. */
export function applyValues(
  doc: AssetDoc,
  materials: Pick<
    MaterialValues,
    "ids" | "base" | "roughnessNew" | "metallicNew"
  >[],
  look: Partial<LookStatement>,
): EditResult {
  const s = surfaceOf(doc);
  const assign = (s.assign ?? []).map((a) => ({ ...a })) as Assignment[];
  for (const m of materials)
    for (const id of m.ids) {
      const a = assign.find((x) => x.id === id);
      if (!a) continue;
      const was = a.material;
      a.material =
        typeof was === "string"
          ? {
              from: was,
              colour: m.base,
              roughness: m.roughnessNew,
              metallic: m.metallicNew,
            }
          : {
              ...was,
              colour: m.base,
              roughness: m.roughnessNew,
              metallic: m.metallicNew,
            };
    }
  const next = {
    ...s,
    assign,
    look: { ...((s as { look?: object }).look ?? {}), ...look },
  };
  const res = setSection(doc, "surface", next as unknown as JsonObject);
  return {
    doc: res.doc,
    change: {
      edit: "surface",
      ids: materials.flatMap((m) => m.ids),
      text: `surface: values from the look picture written (${materials.length} materials, the look's light)`,
    },
  };
}

/** The look a sheet takes from the statements: the flat studio with the stored light over it. */
export function lookOfSurface(
  doc: AssetDoc,
): LookLight & { preset: LookPreset } {
  const stored =
    (surfaceOf(doc) as { look?: Partial<LookStatement> }).look ?? {};
  return { preset: "flat_studio", ...stored } as LookLight & {
    preset: LookPreset;
  };
}

/** n x n linear solve (Gauss with partial pivoting); zeros where singular. */
function solveN(A: number[], b: number[], n: number): number[] {
  const M = A.slice(),
    x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
    if (Math.abs(M[p * n + c]) < 1e-14) continue;
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = M[c * n + k];
        M[c * n + k] = M[p * n + k];
        M[p * n + k] = t;
      }
      const t = x[c];
      x[c] = x[p];
      x[p] = t;
    }
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r * n + c] / M[c * n + c];
      if (!f) continue;
      for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k];
      x[r] -= f * x[c];
    }
  }
  return x.map((v, c) =>
    Math.abs(M[c * n + c]) < 1e-14 ? 0 : v / M[c * n + c],
  );
}
