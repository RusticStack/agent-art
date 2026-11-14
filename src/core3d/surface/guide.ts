// The picture as a guide: a reference picture projected through its camera onto the model's
// texels (only where the camera sees the surface: no hidden faces, no grazing faces), shown on the
// sheet at a stated strength and never exported unless asked. From it, a palette per body or
// region: a proposed colour and roughness class with its evidence, which the agent corrects and
// assigns. And the picture's key light, fitted from how brightness follows the surface normal.
//
// Robust to highlights and shadow: per body, texels are ranked by brightness; the darkest 20 %
// (shadow, occlusion, dirt) and the brightest 30 % (highlights) are left out of the colour, which is
// the median of what remains, channel by channel. Texels the bake marks as closed in (occlusion
// under 0.6) and faces turned more than 70 degrees from the camera are left out first. How far the
// brightest texels rise over the median (the highlight rise) and whether they keep the body's tint
// give the roughness class. With the pictures' light known (fitLight: key direction and ambient
// share), each texel is first divided, in linear light, by how much light reaches its normal, so a
// body seen mostly in its own shade still gets the colour it has where the key falls on it.

import { readFileSync } from "node:fs";
import { readImage } from "../../base/image.js";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { PlaneName } from "../kernel/exact/section.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type { Bake } from "./bake.ts";
import { Bvh } from "./bvh.ts";
import type { Assignment } from "./materials.ts";
import { bodyOf } from "./select.ts";

type V3 = [number, number, number];
type V2 = [number, number];

/** A perspective camera of a picture (the form the reference tools solve: position, axes, focal length in px, centre). */
export interface Basis {
  P: V3;
  r: V3;
  u: V3;
  f: V3;
  F: number;
  cx: number;
  cy: number;
}

/** Where a picture was taken from: a perspective basis, or a plain view with its scale and origin. */
export type PictureCamera =
  | { basis: Basis }
  | {
      view: PlaneName;
      /** Metres per picture pixel. */
      mpp: number;
      /** Picture pixel of the world origin. */
      origin_px: V2;
      mirrored?: boolean;
    };

export interface GuideOptions {
  /** Faces turned further than this from the camera are left out, degrees (default 70). */
  grazing?: number;
}

export interface Guide {
  size: number;
  /** Picture colour per texel, sRGB 0..255. */
  rgb: Uint8ClampedArray;
  /** 0..1 per texel: seen by the camera and facing it (0 where hidden or grazing). */
  weight: Float32Array;
  /** Texels seen. */
  seen: number;
  /** Texels hidden behind another part. */
  hidden: number;
  camera: PictureCamera;
  picture: { width: number; height: number };
  ms: number;
}

/** A picture read from a file or given as RGBA. */
export type GuidePicture =
  string | { width: number; height: number; data: ArrayLike<number> };

function readPicture(p: GuidePicture) {
  if (typeof p !== "string") return p;
  // picture files are read by the base image reader (png, jpeg, webp)
  return readImage(new Uint8Array(readFileSync(p)));
}

/** Picture pixel of a world point, or null when behind a perspective camera. */
export function projectToPicture(cam: PictureCamera, X: V3): V2 | null {
  if ("basis" in cam) {
    const B = cam.basis;
    const vx = X[0] - B.P[0],
      vy = X[1] - B.P[1],
      vz = X[2] - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    if (z <= 1e-9) return null;
    const x = vx * B.r[0] + vy * B.r[1] + vz * B.r[2];
    const y = vx * B.u[0] + vy * B.u[1] + vz * B.u[2];
    return [B.cx + (B.F * x) / z, B.cy - (B.F * y) / z];
  }
  const ax = planeAxes(cam.view);
  const u = X[0] * ax.u[0] + X[1] * ax.u[1] + X[2] * ax.u[2];
  const v = X[0] * ax.v[0] + X[1] * ax.v[1] + X[2] * ax.v[2];
  const sx = cam.mirrored ? -1 : 1;
  return [
    cam.origin_px[0] + (sx * u) / cam.mpp,
    cam.origin_px[1] - v / cam.mpp,
  ];
}

function planeAxes(view: PlaneName): { u: V3; v: V3; n: V3 } {
  const f = PLANES[view];
  if (!f)
    throw new Error(
      `guide: view "${view}" is not one of front, back, left, right, top, bottom`,
    );
  const x = f.xDir as V3,
    n = f.normal as V3;
  return {
    u: x,
    v: [
      n[1] * x[2] - n[2] * x[1],
      n[2] * x[0] - n[0] * x[2],
      n[0] * x[1] - n[1] * x[0],
    ],
    n,
  };
}

/** Unit direction from a surface point toward the camera. */
function towardCamera(cam: PictureCamera, X: V3): V3 {
  if ("basis" in cam) {
    const d: V3 = [
      cam.basis.P[0] - X[0],
      cam.basis.P[1] - X[1],
      cam.basis.P[2] - X[2],
    ];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  }
  return planeAxes(cam.view).n;
}

/** Projects the picture onto the texels the camera sees. */
export function projectGuide(
  mesh: RegionMesh,
  b: Bake,
  picture: GuidePicture,
  cam: PictureCamera,
  opts: GuideOptions = {},
): Guide {
  const t0 = performance.now();
  const img = readPicture(picture);
  const S = b.size,
    N = S * S;
  const rgb = new Uint8ClampedArray(N * 3);
  const weight = new Float32Array(N);
  const cosMin = Math.cos(((opts.grazing ?? 70) * Math.PI) / 180);
  const bvh = new Bvh(mesh.positions, mesh.triangles);
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], mesh.positions[i + a]);
      hi[a] = Math.max(hi[a], mesh.positions[i + a]);
    }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const eps = diag * 2e-4;
  let seen = 0,
    hidden = 0;
  const W = img.width,
    H = img.height,
    D = img.data;
  for (let i = 0; i < N; i++) {
    if (!b.covered[i]) continue;
    const X: V3 = [
      b.position[i * 3],
      b.position[i * 3 + 1],
      b.position[i * 3 + 2],
    ];
    const n: V3 = [b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]];
    const d = towardCamera(cam, X);
    const facing = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
    if (facing < cosMin) continue;
    const p = projectToPicture(cam, X);
    if (!p || p[0] < 0 || p[1] < 0 || p[0] > W - 1 || p[1] > H - 1) continue;
    const far =
      "basis" in cam
        ? Math.hypot(
            cam.basis.P[0] - X[0],
            cam.basis.P[1] - X[1],
            cam.basis.P[2] - X[2],
          ) -
          eps * 2
        : diag * 4;
    if (
      bvh.anyHit(
        X[0] + n[0] * eps,
        X[1] + n[1] * eps,
        X[2] + n[2] * eps,
        d[0],
        d[1],
        d[2],
        far,
      )
    ) {
      hidden++;
      continue;
    }
    // bilinear sample
    const x0 = Math.floor(p[0]),
      y0 = Math.floor(p[1]);
    const fx = p[0] - x0,
      fy = p[1] - y0;
    const x1 = Math.min(W - 1, x0 + 1),
      y1 = Math.min(H - 1, y0 + 1);
    for (let c = 0; c < 3; c++) {
      const v =
        D[(y0 * W + x0) * 4 + c] * (1 - fx) * (1 - fy) +
        D[(y0 * W + x1) * 4 + c] * fx * (1 - fy) +
        D[(y1 * W + x0) * 4 + c] * (1 - fx) * fy +
        D[(y1 * W + x1) * 4 + c] * fx * fy;
      rgb[i * 3 + c] = v;
    }
    // full weight from 45 degrees off the view in, falling to 0 at the grazing limit
    const t = Math.min(
      1,
      (facing - cosMin) / Math.max(1e-3, Math.SQRT1_2 - cosMin),
    );
    weight[i] = t * t * (3 - 2 * t);
    seen++;
  }
  return {
    size: S,
    rgb,
    weight,
    seen,
    hidden,
    camera: cam,
    picture: { width: W, height: H },
    ms: performance.now() - t0,
  };
}

/** The base colour with the guide laid over it at `strength` (for the sheet; the maps keep their own). */
export function withGuide(
  baseColor: Uint8ClampedArray,
  guides: Guide[],
  strength: number,
): Uint8ClampedArray {
  if (!(strength >= 0 && strength <= 1))
    throw new Error(`guide strength ${strength} must be 0 to 1`);
  const out = baseColor.slice();
  const N = out.length / 4;
  for (let i = 0; i < N; i++) {
    let w = 0;
    const acc = [0, 0, 0];
    for (const g of guides) {
      const gw = g.weight[i];
      if (!(gw > 0)) continue;
      for (let c = 0; c < 3; c++) acc[c] += g.rgb[i * 3 + c] * gw;
      w += gw;
    }
    if (!w) continue;
    const a = strength * Math.min(1, w);
    for (let c = 0; c < 3; c++)
      out[i * 4 + c] = out[i * 4 + c] * (1 - a) + (acc[c] / w) * a;
  }
  return out;
}

// ---------------------------------------------------------------- palette

export type RoughnessClass = "matte" | "satin" | "gloss" | "metal";

/** Roughness and metallic each class proposes. */
export const CLASS_VALUES: Record<
  RoughnessClass,
  { roughness: number; metallic: number }
> = {
  matte: { roughness: 0.85, metallic: 0 },
  satin: { roughness: 0.55, metallic: 0 },
  gloss: { roughness: 0.25, metallic: 0 },
  metal: { roughness: 0.35, metallic: 1 },
};

export interface PaletteRow {
  /** The body (or region) name. */
  name: string;
  colour: string;
  class: RoughnessClass;
  roughness: number;
  metallic: number;
  evidence: {
    /** Texels seen in the pictures, and their share of the body's texels. */
    texels: number;
    share: number;
    /** The pictures' light was taken out before reading the colour (fitLight given). */
    delit: boolean;
    /** Brightness (0..1, sRGB luma) at the 20th, 50th and 95th percentile. */
    l20: number;
    l50: number;
    l95: number;
    /** (l95 - l50) / l50: how far the highlights rise over the body's middle tone. */
    rise: number;
    /** Saturation of the middle tone and of the highlights (0..1). */
    sat: number;
    satHigh: number;
  };
  /** Too few texels seen to say (under 30): the row is a guess. */
  weak: boolean;
  /** Texels of another colour inside the body (a panel, a decal), left out of the row. */
  others: number;
}

const luma = (r: number, g: number, b: number) =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
/** sRGB 0..255 to linear 0..1 and back. */
const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (l: number) =>
  255 *
  (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
const linLuma = (r: number, g: number, b: number) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
const satOf = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b);
  return mx > 0 ? (mx - mn) / mx : 0;
};
const hueOf = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    d = mx - mn;
  if (d <= 0) return 0;
  const h =
    mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

/** The samples (rgb triples) of the body's own colour: its hue, or that colour washed toward white or grey. */
function sameColour(s: number[]): number[] {
  const n = s.length / 3;
  if (n < 10) return s;
  // the body's colour: per-channel median of all samples
  const med = [0, 1, 2].map((c) => {
    const v: number[] = [];
    for (let k = 0; k < n; k++) v.push(s[k * 3 + c]);
    v.sort((x, y) => x - y);
    return v[Math.floor(n / 2)];
  });
  const sb = satOf(med[0], med[1], med[2]),
    hb = hueOf(med[0], med[1], med[2]);
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const r = s[k * 3],
      g = s[k * 3 + 1],
      b = s[k * 3 + 2];
    const sa = satOf(r, g, b);
    let keep: boolean;
    if (sb < 0.15) keep = sa < 0.3;
    else {
      const dh = Math.abs(((hueOf(r, g, b) - hb + 540) % 360) - 180);
      keep = dh < 30 || sa < sb * 0.6;
    }
    if (keep) out.push(r, g, b);
  }
  // never fewer than half: then the body is two colours and its median stands
  return out.length >= s.length / 2 ? out : s;
}

const hex = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/**
 * A palette per body (or per region with `by: "region"`) from one or more guides. Each row is a
 * proposal with its evidence; `paletteAssignments` turns rows into assignments.
 */
export function samplePalette(
  b: Bake,
  guides: Guide[],
  opts: {
    by?: "body" | "region";
    owners?: Map<string, string>;
    minTexels?: number;
    /** The pictures' light (from fitLight): taken out of each texel before the colour is read. */
    light?: { key: V3; ambient: number };
    /** The mesh, with `light`: texels another part shades from the key are lit by the ambient share only. */
    mesh?: RegionMesh;
  } = {},
): PaletteRow[] {
  const by = opts.by ?? "body";
  const groupOfFace = b.faceNames.map((n) =>
    by === "body" ? bodyOf(n, opts.owners) : n,
  );
  const groups = [...new Set(groupOfFace)].sort();
  const gi = new Map(groups.map((g, i) => [g, i]));
  const faceGroup = groupOfFace.map((g) => gi.get(g)!);
  const samples: number[][] = groups.map(() => []);
  const light = opts.light;
  const shadows =
    light && opts.mesh ? castShadow(opts.mesh, b, light.key) : null;
  const total = new Int32Array(groups.length);
  const N = b.size * b.size;
  for (let i = 0; i < N; i++) {
    if (!b.covered[i] || b.face[i] < 0) continue;
    const g = faceGroup[b.face[i]];
    total[g]++;
    if (b.occlusion.length && b.occlusion[i] < 0.6) continue;
    // the best-facing guide that sees this texel
    let best = -1,
      bw = 0.5;
    guides.forEach((gd, k) => {
      if (gd.weight[i] > bw) {
        bw = gd.weight[i];
        best = k;
      }
    });
    if (best < 0) continue;
    const gd = guides[best];
    let r = gd.rgb[i * 3],
      gg = gd.rgb[i * 3 + 1],
      bb = gd.rgb[i * 3 + 2];
    if (light) {
      // the light taken out: divided (in linear light) by how much of it reaches this normal
      const k = light.key;
      const d =
        b.normal[i * 3] * k[0] +
        b.normal[i * 3 + 1] * k[1] +
        b.normal[i * 3 + 2] * k[2];
      const sh = Math.max(
        0.2,
        light.ambient +
          (shadows?.[i] ? 0 : (1 - light.ambient) * Math.max(0, d)),
      );
      r = toSrgb(toLinear(r) / sh);
      gg = toSrgb(toLinear(gg) / sh);
      bb = toSrgb(toLinear(bb) / sh);
    }
    samples[g].push(r, gg, bb);
  }
  const rows: PaletteRow[] = [];
  groups.forEach((name, g) => {
    const all = samples[g];
    if (!all.length) return;
    // another colour inside the body (a panel, a decal, the backdrop at a silhouette) is left out:
    // a sample keeps the body's hue, or is the body's colour washed toward white or grey (a highlight)
    const s = sameColour(all);
    const n = s.length / 3;
    const idx = Array.from({ length: n }, (_, k) => k);
    const L = idx.map((k) => luma(s[k * 3], s[k * 3 + 1], s[k * 3 + 2]));
    idx.sort((a, c) => L[a] - L[c] || a - c);
    const at = (q: number) => L[idx[Math.min(n - 1, Math.floor(q * (n - 1)))]];
    const mid = idx.slice(
      Math.floor(n * 0.2),
      Math.max(Math.floor(n * 0.2) + 1, Math.ceil(n * 0.7)),
    );
    const med = [0, 1, 2].map((c) => {
      const v = mid.map((k) => s[k * 3 + c]).sort((x, y) => x - y);
      return v[Math.floor(v.length / 2)];
    });
    const high = idx.slice(Math.floor(n * 0.95));
    const hm = [0, 1, 2].map(
      (c) =>
        high.reduce((a, k) => a + s[k * 3 + c], 0) / Math.max(1, high.length),
    );
    const l20 = at(0.2),
      l50 = at(0.5),
      l95 = at(0.95);
    const rise = (l95 - l50) / Math.max(l50, 0.03);
    const sat = satOf(med[0], med[1], med[2]);
    const satHigh = satOf(hm[0], hm[1], hm[2]);
    // highlights that keep the body's tint on a tinted body, or a bright grey that rises: metal
    // (a white highlight on a tinted body is a clear coat or plastic: satin or gloss by how far it rises)
    let cls: RoughnessClass;
    if (rise < 0.45) cls = "matte";
    else if (
      (sat > 0.2 && satHigh > sat * 0.6) ||
      (l50 > 0.3 && sat < 0.15 && satHigh < 0.2)
    )
      cls = "metal";
    else cls = rise < 1.2 ? "satin" : "gloss";
    rows.push({
      name,
      colour: hex(med),
      others: all.length / 3 - n,
      class: cls,
      ...CLASS_VALUES[cls],
      evidence: {
        texels: all.length / 3,
        share: all.length / 3 / Math.max(1, total[g]),
        delit: !!light,
        l20: +l20.toFixed(3),
        l50: +l50.toFixed(3),
        l95: +l95.toFixed(3),
        rise: +rise.toFixed(2),
        sat: +sat.toFixed(2),
        satHigh: +satHigh.toFixed(2),
      },
      weak: n < (opts.minTexels ?? 30),
    });
  });
  return rows;
}

/** The palette as a short table: body, colour, class (roughness, metallic), evidence. */
export function paletteTable(rows: PaletteRow[]): string {
  const head =
    "body | colour | class (rough, metal) | evidence: texels seen (share), brightness p20/p50/p95, highlight rise, saturation mid/high";
  const lines = rows.map(
    (r) =>
      `${r.name} | ${r.colour} | ${r.class} (${r.roughness}, ${r.metallic}) | ${r.evidence.texels} (${Math.round(r.evidence.share * 100)} %${r.evidence.delit ? ", light taken out" : ""}), ${r.evidence.l20}/${r.evidence.l50}/${r.evidence.l95}, rise ${r.evidence.rise}, sat ${r.evidence.sat}/${r.evidence.satHigh}${r.others ? `, ${r.others} of another colour left out` : ""}${r.weak ? " WEAK: few texels seen" : ""}`,
  );
  const unseen = "bodies not in the table were not seen by any picture";
  return [
    `palette: ${rows.length} rows from the pictures (proposals: correct, then assign)`,
    head,
    ...lines,
    unseen,
  ].join("\n");
}

/** Rows (whole or edited) to assignments, one per row, by body (or region). */
export function paletteAssignments(
  rows: Pick<PaletteRow, "name" | "colour" | "roughness" | "metallic">[],
  by: "body" | "region" = "body",
): Assignment[] {
  return rows.map((r) => ({
    id: `pal-${r.name.replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 48),
    ...(by === "body" ? { body: r.name } : { face: r.name }),
    material: {
      colour: r.colour,
      roughness: r.roughness,
      metallic: r.metallic,
    },
  }));
}

// ---------------------------------------------------------------- light

/**
 * The picture's key light from the guides: brightness is fitted as a body's own level plus a
 * light vector dotted with the surface normal, in linear light (highlights, the brightest 5 % per
 * body, left out). Returns the unit direction toward the light in world axes, the share of the
 * light that is ambient (fitted after the direction), and how much of the brightness variation the
 * direction explains.
 */
export function fitLight(
  b: Bake,
  guides: Guide[],
  owners?: Map<string, string>,
  mesh?: RegionMesh,
): {
  key: V3;
  ambient: number;
  explained: number;
  texels: number;
  shadowed: number;
} {
  const first = fitOnce(b, guides, owners);
  if (!mesh) return { ...first, shadowed: 0 };
  // again without the texels other parts shade from the first key (cast shadows are not the normal's doing)
  const skip = castShadow(mesh, b, first.key);
  let shadowed = 0;
  for (let i = 0; i < skip.length; i++) shadowed += skip[i];
  return { ...fitOnce(b, guides, owners, skip), shadowed };
}

function fitOnce(
  b: Bake,
  guides: Guide[],
  owners?: Map<string, string>,
  skip?: Uint8Array,
): { key: V3; ambient: number; explained: number; texels: number } {
  const groupOfFace = b.faceNames.map((n) => bodyOf(n, owners));
  const groups = [...new Set(groupOfFace)];
  const gi = new Map(groups.map((g, i) => [g, i]));
  const per = groups.map(() => ({ L: [] as number[], n: [] as number[] }));
  const N = b.size * b.size;
  for (let i = 0; i < N; i++) {
    if (!b.covered[i] || b.face[i] < 0 || skip?.[i]) continue;
    if (b.occlusion.length && b.occlusion[i] < 0.6) continue;
    for (const g of guides) {
      if (!(g.weight[i] > 0.5)) continue;
      const p = per[gi.get(groupOfFace[b.face[i]])!];
      p.L.push(linLuma(g.rgb[i * 3], g.rgb[i * 3 + 1], g.rgb[i * 3 + 2]));
      p.n.push(b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]);
    }
  }
  // centred normal equations: sum over bodies of (n - mean n)(n - mean n)^T k = sum (n - mean n)(L - mean L)
  const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const r = [0, 0, 0];
  let count = 0,
    varL = 0;
  const kept: { L: number[]; n: number[] }[] = [];
  const raw: { L: number[]; n: number[] }[] = [];
  for (const p of per) {
    const m = p.L.length;
    if (m < 20) continue;
    const order = p.L.map((_, k) => k).sort((a, c) => p.L[a] - p.L[c]);
    const keep = order.slice(0, Math.floor(m * 0.95));
    const mL = keep.reduce((s, k) => s + p.L[k], 0) / keep.length;
    const mn = [0, 1, 2].map(
      (a) => keep.reduce((s, k) => s + p.n[k * 3 + a], 0) / keep.length,
    );
    const kL: number[] = [],
      kn: number[] = [];
    for (const k of keep) {
      const dL = p.L[k] - mL;
      const dn = [
        p.n[k * 3] - mn[0],
        p.n[k * 3 + 1] - mn[1],
        p.n[k * 3 + 2] - mn[2],
      ];
      for (let a = 0; a < 3; a++) {
        for (let c = 0; c < 3; c++) A[a * 3 + c] += dn[a] * dn[c];
        r[a] += dn[a] * dL;
      }
      varL += dL * dL;
      kL.push(dL);
      kn.push(...dn);
      count++;
    }
    kept.push({ L: kL, n: kn });
    raw.push({
      L: keep.map((k) => p.L[k]),
      n: keep.flatMap((k) => [p.n[k * 3], p.n[k * 3 + 1], p.n[k * 3 + 2]]),
    });
  }
  if (count < 50)
    throw new Error(
      `guide: ${count} texels seen; too few to fit the light (50 or more)`,
    );
  for (let a = 0; a < 3; a++) A[a * 4] += 1e-6 * count;
  const k = solve3(A, r);
  let res = 0;
  for (const p of kept)
    for (let j = 0; j < p.L.length; j++) {
      const e =
        p.L[j] -
        (k[0] * p.n[j * 3] + k[1] * p.n[j * 3 + 1] + k[2] * p.n[j * 3 + 2]);
      res += e * e;
    }
  const l = Math.hypot(k[0], k[1], k[2]) || 1;
  const key: V3 = [k[0] / l, k[1] / l, k[2] / l];
  // the ambient share: brightness = level per body x (ambient + (1 - ambient) max(0, n . key)),
  // the share with the least squared error over 0.05 to 0.95
  let ambient = 0.4,
    bestE = Infinity;
  for (let a = 0.05; a < 0.951; a += 0.05) {
    let e = 0;
    for (const p of raw) {
      let sy = 0,
        ss = 0;
      const sh = p.L.map((_, j) => {
        const d =
          p.n[j * 3] * key[0] +
          p.n[j * 3 + 1] * key[1] +
          p.n[j * 3 + 2] * key[2];
        return a + (1 - a) * Math.max(0, d);
      });
      for (let j = 0; j < p.L.length; j++) {
        sy += sh[j] * p.L[j];
        ss += sh[j] * sh[j];
      }
      const level = ss > 0 ? sy / ss : 0;
      for (let j = 0; j < p.L.length; j++) e += (p.L[j] - level * sh[j]) ** 2;
    }
    if (e < bestE) {
      bestE = e;
      ambient = +a.toFixed(2);
    }
  }
  return {
    key,
    ambient,
    explained: varL > 0 ? Math.max(0, 1 - res / varL) : 0,
    texels: count,
  };
}

/** Per texel: 1 where another part stands between the surface and the key light. */
export function castShadow(mesh: RegionMesh, b: Bake, key: V3): Uint8Array {
  const bvh = new Bvh(mesh.positions, mesh.triangles);
  const N = b.size * b.size;
  const out = new Uint8Array(N);
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < mesh.positions.length; i++) {
    lo = Math.min(lo, mesh.positions[i]);
    hi = Math.max(hi, mesh.positions[i]);
  }
  const eps = (hi - lo) * 2e-4;
  const far = (hi - lo) * 4;
  for (let i = 0; i < N; i++) {
    if (!b.covered[i]) continue;
    const nx = b.normal[i * 3],
      ny = b.normal[i * 3 + 1],
      nz = b.normal[i * 3 + 2];
    if (nx * key[0] + ny * key[1] + nz * key[2] <= 0) continue;
    const x = b.position[i * 3] + nx * eps,
      y = b.position[i * 3 + 1] + ny * eps,
      z = b.position[i * 3 + 2] + nz * eps;
    if (bvh.anyHit(x, y, z, key[0], key[1], key[2], far)) out[i] = 1;
  }
  return out;
}

function solve3(A: number[], b: number[]): V3 {
  const [a, bb, c, d, e, f, g, h, i] = A;
  const det = a * (e * i - f * h) - bb * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(det) > 1e-18)) return [0, 1, 0];
  const inv = [
    e * i - f * h,
    c * h - bb * i,
    bb * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    bb * g - a * h,
    a * e - bb * d,
  ].map((v) => v / det);
  return [
    inv[0] * b[0] + inv[1] * b[1] + inv[2] * b[2],
    inv[3] * b[0] + inv[4] * b[1] + inv[5] * b[2],
    inv[6] * b[0] + inv[7] * b[1] + inv[8] * b[2],
  ];
}

// ---------------------------------------------------------------- the look service's camera

/** A perspective basis as the look service's camera (position, target, fov; matrix and projection for roll and shift). */
export function lookCameraOf(B: Basis, W: number, H: number, distance = 1) {
  const fov = (2 * Math.atan(H / 2 / B.F) * 180) / Math.PI;
  const target: V3 = [
    B.P[0] + B.f[0] * distance,
    B.P[1] + B.f[1] * distance,
    B.P[2] + B.f[2] * distance,
  ];
  const matrix = [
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
  ];
  const sx = B.cx - W / 2,
    sy = B.cy - H / 2;
  const far = distance * 4,
    near = Math.max(far / 20000, 1e-4);
  const t = Math.tan((fov * Math.PI) / 360);
  const aspect = W / H;
  const projection = [
    1 / (t * aspect),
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
  ];
  return { fov, position: B.P, target, matrix, projection, aspect };
}
