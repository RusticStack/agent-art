// Lit clay and colour sheets on the CPU renderer (package B3, OPT18 plan section B): the scene of
// the studio page (src/core3d/look/page/studio.js) worked out in Node, each tile drawn by the
// lit pass of native/render (shade.rs), and the 2D part of the sheet (bands, labels, scale bars)
// composed here with the vector sans of src/base/vfont.js, in capitals.
//
// What this draws: orthographic views of a clay or colours sheet, with or without the look's
// light (key with ray shadows, light from above, sky and ground ambient, fill, rim, the mat that
// catches the key's shadow), feature edges, the tone curve, exposure and the dark surround.
// Later packages (B4 to B6c) added the rest; since B6c (references and the overlay) there is no
// browser to fall back on, and `cpuUnsupported` names a field no package draws (the sheet is refused).
//
// Package B4 adds the textured mode (surface maps: base colour, metallic-roughness with its
// occlusion, emissive, normal map in file or screen tangents, alpha test), materials (clear coat,
// thin glass), the three surrounds prefiltered (envmap.ts) and the mat's contact shadow.
import { vfontPixels, vfontWidth } from "../../base/vfont.js";
import { decodePNG, encodePNG } from "../../base/png.js";
import { Bvh } from "../surface/bvh.ts";
import {
  FAULT,
  drawOutlines,
  fillTriangles,
  fontSafe,
  fitStats,
  hexRgb as overlayRgb,
  idsOf,
  lines as drawLines,
  markDisc,
  referenceMask,
  resampleCropOver,
  regionSpots,
  ring,
  stroke,
  surfaceDepth,
  toPixel,
} from "./overlay.ts";
import type { FitNumbers, RefOutline, Tile } from "./overlay.ts";
import type {
  LitScene,
  RasterKernels,
  SurfaceScene,
} from "../backends/kernels.ts";
import { prefiltered } from "./envmap.ts";
import { lumOf, probeFrame, rowsTimes } from "./probe.ts";
import type { ProbeInput } from "./probe.ts";
import type { EnvKind } from "./envmap.ts";
import type { WireEnvironment } from "./environment.ts";
import type { WireMaterial } from "./materials.ts";
import type {
  TileRect,
  WireSheet,
  WireSheetRequest,
  WireView,
} from "../backends/renderer.ts";
import { bytesOf } from "../backends/renderer.ts";
import { glbLookMesh } from "../backends/gltf.ts";
import type { GlbLookSurface } from "../backends/gltf.ts";

// Studio constants: the same as studio.js.
const DARK_SURROUND = "#14171b";
const BACKDROP = "#4d6a86";
const BAND = "#1c2127";
const LABEL = "#e8edf2";
const CLAY = "#b4b4b4";
const EDGE = "#15181c";
const HARD = "#f2b134"; // hard edges, when asked for
const SEAM = "#0b0d10"; // lines drawn on the panels (seams), not built
const GLASS = "#9fd3f0"; // the see-through tint of glass regions (studio.js GLASS)
const MARK_EDGE = overlayRgb("#ff4fd8"); // named edges and landmarks
const EDGE_ANGLE = 20;
const MARGIN = 0.06;
const KEY = [-0.55, 0.75, 0.65];
const KEY_STRENGTH = 1.9;
const FILL_STRENGTH = 0.55;
const BOUNCE_STRENGTH = 0.35;
/** Shadow rays per pixel (B1's table: S = 16 for clay and colours). */
export const SHADOW_SAMPLES = 16;
/** Label cap height as a share of the band (40 px band: 14 px capitals). */
const CAP_SHARE = 0.35;
/** One constant: resolve on encoded values (the old edge weight) instead of linear light. */
export const ENCODED_RESOLVE = false;

type V3 = [number, number, number];
type Look = {
  shadows?: boolean;
  ground?: string | false;
  key?: number;
  dir?: number[];
  top?: number;
  ambient?: number;
  underside?: string;
  fill?: number;
  rim?: number;
  contact?: number;
  environment?: number;
  exposure?: number;
  key_colour?: string;
  sky?: string;
  up?: number[];
  soft_mm?: number;
  contact_mm?: number;
  shadow?: number;
  shadow_length?: number;
  backdrop?: string;
  check?: string[];
  probe?: unknown;
};
type WireTexture = {
  uv: unknown;
  baseColor: Uint8Array;
  metallicRoughness: Uint8Array | null;
  emissive: Uint8Array | null;
  occlusion: number;
  environment: boolean;
  height?: Uint8Array;
  heightRange?: number;
  normal?: Uint8Array;
  repeat?: boolean;
  alphaTest?: number;
};
type Req = WireSheetRequest & {
  normals?: Uint8Array | string | null;
  tangents?: Uint8Array | null;
  texture?: WireTexture | null;
  materials?: { list: WireMaterial[]; of: unknown; reflect: number } | null;
  /** The surface's normal map (and its occlusion in R) on a clay, colours or materials sheet. */
  detail?: {
    uv: unknown;
    normal: Uint8Array;
    metallicRoughness: Uint8Array | null;
    occlusion: number;
  } | null;
  environment?: WireEnvironment;
  look?: Look | null;
  tone?: number | null;
  exposure?: number;
  surround?: string;
  light?: { key?: number[]; ratio?: number; world?: boolean };
  [k: string]: unknown;
};

const empty = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === false ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" &&
    !ArrayBuffer.isView(v) &&
    !Array.isArray(v) &&
    Object.keys(v as object).length === 0);

/** Fields the CPU sheet reads; any other field that is set sends the sheet to the browser. */
const KNOWN = new Set([
  "positions",
  "indices",
  "faceColors",
  "normals",
  "useColors",
  "clay",
  "edges",
  "look",
  "scale",
  "focus",
  "views",
  "tile",
  "band",
  "gap",
  "columns",
  "tone",
  "exposure",
  "surround",
  "light",
  "measure",
  "textured",
  "hardEdges",
  "texture",
  "tangents",
  "materials",
  "environment",
  "seams",
  "regions",
  "marks",
  "faults",
  "fit",
  "glass",
  "detail",
  "glb",
  "glbImages",
  "reference",
  "referenceExtra",
  "referencePixels",
]);

/** Textured mode's own surround strength (studio.js ENV_INTENSITY). */
const ENV_INTENSITY = 0.9;

/** Why this sheet cannot be drawn on the CPU (the first field), or null when it can. */
export function cpuUnsupported(req: Req): string | null {
  for (const [k, v] of Object.entries(req)) {
    if (KNOWN.has(k)) continue;
    if (!empty(v)) return k;
  }
  if (req.textured && !req.texture && !req.glb) return "textured (a .glb file)";
  if (req.reference && !req.referencePixels)
    return "reference (its picture not decoded: referencePixels)";

  if (
    req.scale &&
    req.scale.mode !== "fit" &&
    req.scale.mode !== "shared" &&
    req.scale.mode !== "fixed"
  )
    return "scale";
  return null;
}

// ---- colour
const srgbToLinear = (c: number) =>
  c < 0.04045
    ? c * 0.0773993808
    : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
function hexRgb(h: string): V3 {
  const s = h.replace("#", "");
  const n = parseInt(s.length === 3 ? s.replace(/./g, (c) => c + c) : s, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
const linHex = (h: string): V3 => hexRgb(h).map(srgbToLinear) as V3;

// ---- small vector maths (f64)
type Q = [number, number, number, number];
const qAxis = (ax: V3, a: number): Q => {
  const s = Math.sin(a / 2);
  return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a / 2)];
};
const qMul = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
function qRot(q: Q, v: number[]): V3 {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}
const qInv = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];
/** three's setFromUnitVectors. */
function qFromTo(a: V3, b: V3): Q {
  let r = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + 1;
  let q: Q;
  if (r < 1e-8) {
    r = 0;
    q =
      Math.abs(a[0]) > Math.abs(a[2])
        ? [-a[1], a[0], 0, r]
        : [0, -a[2], a[1], r];
  } else
    q = [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
      r,
    ];
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
const unit = (v: number[]): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** studio.js `orient`: the model turned for a view (el about x after -az about y). */
const orient = (az: number, el: number): Q =>
  qMul(
    qAxis([1, 0, 0], (el * Math.PI) / 180),
    qAxis([0, 1, 0], (-az * Math.PI) / 180),
  );

// ---- labels (studio.js `label`, in the vector sans)
function niceLength(maxMetres: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(maxMetres)));
  for (const k of [5, 2, 1]) if (k * p <= maxMetres) return k * p;
  return p;
}
function metresText(m: number): string {
  if (m >= 1) return `${+m.toPrecision(3)} m`;
  if (m >= 0.01) return `${+(m * 100).toPrecision(3)} cm`;
  return `${+(m * 1000).toPrecision(3)} mm`;
}
function mppText(mpp: number): string {
  return mpp >= 0.001
    ? `${+(mpp * 1000).toPrecision(3)} mm/px`
    : `${+(mpp * 1e6).toPrecision(3)} µm/px`;
}

class Canvas {
  rgba: Uint8Array;
  w: number;
  h: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.rgba = new Uint8Array(w * h * 4);
  }
  rect(x: number, y: number, w: number, h: number, c: V3): void {
    const x0 = Math.max(0, Math.round(x)),
      y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + w)),
      y1 = Math.min(this.h, Math.round(y + h));
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const o = (j * this.w + i) * 4;
        this.rgba[o] = Math.round(c[0] * 255);
        this.rgba[o + 1] = Math.round(c[1] * 255);
        this.rgba[o + 2] = Math.round(c[2] * 255);
        this.rgba[o + 3] = 255;
      }
  }
  blit(src: Uint8Array, x: number, y: number, w: number, h: number): void {
    for (let j = 0; j < h; j++) {
      const yy = y + j;
      if (yy < 0 || yy >= this.h) continue;
      this.rgba.set(
        src.subarray(j * w * 4, (j + 1) * w * 4),
        (yy * this.w + x) * 4,
      );
    }
  }
  /** The rows of a rectangle (inside the canvas), as a tile's RGBA. */
  extract(x: number, y: number, w: number, h: number): Uint8Array {
    const o = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++)
      o.set(
        this.rgba.subarray(
          ((y + j) * this.w + x) * 4,
          ((y + j) * this.w + x + w) * 4,
        ),
        j * w * 4,
      );
    return o;
  }
  /** Text at cap height `cap`, its baseline at `base`; align left from x, or right ending at x. */
  text(
    s: string,
    x: number,
    base: number,
    cap: number,
    c: V3,
    align: "left" | "right",
    weight = 0.35,
  ): void {
    const p = vfontPixels(s, cap, { weight });
    const left = Math.round(align === "left" ? x + p.left : x - p.width + 1);
    const top = Math.round(base - p.baseline);
    for (let j = 0; j < p.height; j++)
      for (let i = 0; i < p.width; i++) {
        const a = p.mask[j * p.width + i];
        if (!(a > 0)) continue;
        const X = left + i,
          Y = top + j;
        if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
        const o = (Y * this.w + X) * 4;
        for (let k = 0; k < 3; k++)
          this.rgba[o + k] = Math.round(
            this.rgba[o + k] * (1 - a) + c[k] * 255 * a,
          );
      }
  }
}

function label(
  cv: Canvas,
  text: string,
  x: number,
  y: number,
  w: number,
  band: number,
  mpp: number | null,
): void {
  cv.rect(x, y, w, band, hexRgb(BAND));
  const cap = Math.round(band * CAP_SHARE);
  const base = Math.round(y + band / 2 + cap / 2);
  const col = hexRgb(LABEL);
  cv.text(fontSafe(text), x + 10, base, cap, col, "left");
  if (mpp) {
    const len = niceLength(mpp * w * 0.25);
    const px = Math.round(len / mpp);
    const right = x + w - 12;
    const yb = y + band / 2;
    cv.text(
      `${metresText(len)}  (${mppText(mpp)})`,
      right - px - 10,
      base,
      cap,
      col,
      "right",
    );
    cv.rect(right - px, yb - 2, px, 4, col);
    cv.rect(right - px, yb - 9, 2, 18, col);
    cv.rect(right - 2, yb - 9, 2, 18, col);
  }
}

// ---- the model (studio.js `buildMesh`, clay and colours only)
type Model = {
  /** Corners per triangle, centred on the box centre (9 numbers each). */
  pts: Float64Array;
  nrm: Float64Array;
  col: Float64Array;
  /** Crease lines, centred (6 numbers each). */
  lines: Float64Array;
  center: V3;
  /** 6 per triangle (texture), else empty. */
  uv: Float64Array;
  /** File tangents, 12 per triangle, else empty. */
  tan: Float64Array;
  /** Material per triangle (0: the sheet's own), else empty. */
  matOf: Uint32Array;
};

function f32(b: unknown): Float32Array {
  const u = bytesOf(b as Uint8Array);
  const c = new Uint8Array(u.byteLength);
  c.set(u);
  return new Float32Array(c.buffer, 0, c.byteLength / 4);
}
function u32(b: unknown): Uint32Array {
  const u = bytesOf(b as Uint8Array);
  const c = new Uint8Array(u.byteLength);
  c.set(u);
  return new Uint32Array(c.buffer, 0, c.byteLength / 4);
}

/** three's EdgesGeometry: edges of facets meeting at more than `deg` degrees, and open edges. */
export function creaseLines(pts: Float64Array, deg: number): Float64Array {
  const PREC = 1e4;
  const cos = Math.cos((deg * Math.PI) / 180);
  const T = pts.length / 9;
  const key = (t: number, k: number) =>
    `${Math.round(pts[t * 9 + k * 3] * PREC)},${Math.round(pts[t * 9 + k * 3 + 1] * PREC)},${Math.round(pts[t * 9 + k * 3 + 2] * PREC)}`;
  const seen = new Map<
    string,
    { t: number; a: number; b: number; n: V3 } | null
  >();
  const out: number[] = [];
  const push = (t: number, a: number, b: number) => {
    for (const k of [a, b])
      out.push(
        pts[t * 9 + k * 3],
        pts[t * 9 + k * 3 + 1],
        pts[t * 9 + k * 3 + 2],
      );
  };
  for (let t = 0; t < T; t++) {
    const p = (k: number): V3 => [
      pts[t * 9 + k * 3],
      pts[t * 9 + k * 3 + 1],
      pts[t * 9 + k * 3 + 2],
    ];
    const [a, b, c] = [p(0), p(1), p(2)];
    const cb = [c[0] - b[0], c[1] - b[1], c[2] - b[2]],
      ab = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const n = unit([
      cb[1] * ab[2] - cb[2] * ab[1],
      cb[2] * ab[0] - cb[0] * ab[2],
      cb[0] * ab[1] - cb[1] * ab[0],
    ]);
    const ks = [key(t, 0), key(t, 1), key(t, 2)];
    if (ks[0] === ks[1] || ks[1] === ks[2] || ks[2] === ks[0]) continue;
    for (let j = 0; j < 3; j++) {
      const j1 = (j + 1) % 3;
      const fwd = `${ks[j]}_${ks[j1]}`,
        rev = `${ks[j1]}_${ks[j]}`;
      const o = seen.get(rev);
      if (o) {
        if (o.n[0] * n[0] + o.n[1] * n[1] + o.n[2] * n[2] <= cos)
          push(o.t, o.a, o.b);
        seen.set(rev, null);
      } else if (o === undefined) seen.set(fwd, { t, a: j, b: j1, n });
    }
  }
  for (const v of seen.values()) if (v) push(v.t, v.a, v.b);
  return Float64Array.from(out);
}

// ---- a .glb's own surface (the page's GLTFLoader): per corner uv, normals and tangents, a material
// per triangle, the images decoded (glbImages: by the caller, any format; else PNG here)
type GlbImage = { width: number; height: number; rgba: Uint8Array };
const GLB = new WeakMap<object, GlbLookSurface | null>();
function glbSurface(req: Req): GlbLookSurface | null {
  if (!req.glb || !req.textured || req.texture) return null;
  if (!GLB.has(req))
    GLB.set(req, glbLookMesh(bytesOf(req.glb as never)).surface);
  return GLB.get(req) ?? null;
}
function glbImage(
  req: Req,
  s: GlbLookSurface,
  tex: number | undefined,
): GlbImage | null {
  if (tex === undefined) return null;
  const im = s.textures[tex];
  if (im === undefined || im < 0) return null;
  const given = (req.glbImages as (GlbImage | null)[] | undefined)?.[im];
  if (given) return nearestUp(given, s.nearest[tex]);
  const src = s.images[im];
  if (!src)
    throw new Error(`look: glb image ${im} is not in the file's binary chunk`);
  if (src.mime !== "image/png")
    throw new Error(
      `look: glb image ${im} (${src.mime}) needs decoding first (glbImages)`,
    );
  const p = rgbaOf(src.data, `glb image ${im}`);
  return nearestUp({ width: p.w, height: p.h, rgba: p.d }, s.nearest[tex]);
}
/**
 * A sampler that magnifies by nearest texel: the image repeated per texel to at least 256 px a
 * side (at most 2048), so the renderer's linear filter blurs only the texel borders.
 */
function nearestUp(im: GlbImage, nearest: boolean | undefined): GlbImage {
  if (!nearest) return im;
  const k = Math.max(
    1,
    Math.min(
      Math.ceil(256 / Math.min(im.width, im.height)),
      Math.floor(2048 / Math.max(im.width, im.height)),
    ),
  );
  if (k === 1) return im;
  const w = im.width * k,
    h = im.height * k;
  const d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (Math.floor(y / k) * im.width + Math.floor(x / k)) * 4;
      d.set(im.rgba.subarray(o, o + 4), (y * w + x) * 4);
    }
  return { width: w, height: h, rgba: d };
}

function buildModel(req: Req): Model {
  const gs = glbSurface(req);
  if (gs) {
    // the file's normals and tangents (three reads them), no feature lines (the page draws none)
    req = {
      ...req,
      normals: gs.normals ? new Uint8Array(gs.normals.buffer) : null,
      tangents:
        gs.normals && gs.tangents ? new Uint8Array(gs.tangents.buffer) : null,
      edges: "none",
      useColors: false,
      clay: "#ffffff",
    } as Req;
  }
  const pos = f32(req.positions);
  const idx = u32(req.indices);
  const T = idx.length / 3;
  const flat = new Float32Array(T * 9);
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++)
      for (let a = 0; a < 3; a++)
        flat[t * 9 + k * 3 + a] = pos[idx[t * 3 + k] * 3 + a];
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < flat.length; i++) {
    const a = i % 3;
    if (flat[i] < lo[a]) lo[a] = flat[i];
    if (flat[i] > hi[a]) hi[a] = flat[i];
  }
  const center: V3 = [
    (lo[0] + hi[0]) / 2,
    (lo[1] + hi[1]) / 2,
    (lo[2] + hi[2]) / 2,
  ];
  // three moves the geometry in f32
  const pts = new Float64Array(T * 9);
  for (let i = 0; i < pts.length; i++)
    pts[i] = Math.fround(flat[i] - center[i % 3]);
  const nrm = new Float64Array(T * 9);
  if (req.normals) {
    const n = f32(req.normals);
    for (let i = 0; i < nrm.length; i++) nrm[i] = n[i];
  } else
    for (let t = 0; t < T; t++) {
      const o = t * 9;
      const cb = [
        pts[o + 6] - pts[o + 3],
        pts[o + 7] - pts[o + 4],
        pts[o + 8] - pts[o + 5],
      ];
      const ab = [
        pts[o] - pts[o + 3],
        pts[o + 1] - pts[o + 4],
        pts[o + 2] - pts[o + 5],
      ];
      const n = unit([
        cb[1] * ab[2] - cb[2] * ab[1],
        cb[2] * ab[0] - cb[0] * ab[2],
        cb[0] * ab[1] - cb[1] * ab[0],
      ]);
      for (let k = 0; k < 3; k++) nrm.set(n, o + k * 3);
    }
  const col = new Float64Array(T * 3);
  if (req.useColors && req.faceColors) {
    const fc = f32(req.faceColors);
    for (let i = 0; i < col.length; i++) col[i] = srgbToLinear(fc[i]);
  } else {
    const c = linHex(req.clay || CLAY);
    for (let t = 0; t < T; t++) col.set(c, t * 3);
  }
  const edges = req.edges || "feature";
  const lines =
    edges === "feature" ? creaseLines(pts, EDGE_ANGLE) : new Float64Array(0);
  const uvFrom = req.texture
    ? req.texture.uv
    : req.detail
      ? req.detail.uv
      : null;
  const uv = gs
    ? Float64Array.from(gs.uv)
    : uvFrom
      ? Float64Array.from(f32(uvFrom))
      : new Float64Array(0);
  const tan =
    (req.texture || req.detail || gs) && req.tangents && req.normals
      ? Float64Array.from(f32(req.tangents))
      : new Float64Array(0);
  // materials: triangles of material i wear entry i (0: the sheet's own); glass regions without
  // materials wear entry 1, a pane (studio.js: the studio tint in clay, the face's own colour)
  let matOf = gs
    ? gs.matOf
    : req.materials
      ? u32(req.materials.of)
      : new Uint32Array(0);
  if (!req.materials && req.glass) {
    matOf = new Uint32Array(T);
    const gc = linHex(GLASS);
    for (const t of u32(req.glass)) {
      matOf[t] = 1;
      if (!(req.useColors && req.faceColors)) col.set(gc, t * 3);
    }
  }
  return { pts, nrm, col, lines, center, uv, tan, matOf };
}

// ---- the contact shadow (studio.js `contactShadow`): the model seen from below, each point
// weighted by how close it is to the mat, blurred to the softness, as opacities on the mat
type ContactGrid = {
  n: number;
  cell: number;
  S: number;
  y: number;
  a: Float32Array;
};
function contactGrid(
  p: Float64Array,
  R: number,
  minY: number,
  strength: number,
  soft: number,
  contactMm: number | undefined,
): ContactGrid {
  const S = 3.2 * R;
  const N = Math.min(1024, Math.max(256, Math.ceil(S / (soft / 2))));
  const cell = S / N;
  const near = new Float32Array(N * N);
  const reach = Math.min(R * 0.25, (contactMm ?? 3) / 1000);
  const close = (y: number) => Math.max(0, 1 - (y - minY) / reach);
  for (let t = 0; t < p.length; t += 9) {
    const ys = [p[t + 1], p[t + 4], p[t + 7]];
    if (Math.min(ys[0], ys[1], ys[2]) - minY > reach) continue;
    const P = [0, 1, 2].map((k) => [
      (p[t + k * 3] + S / 2) / cell,
      (S / 2 - p[t + k * 3 + 2]) / cell,
      close(ys[k]),
    ]);
    const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))),
      x1 = Math.min(N - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))),
      y1 = Math.min(N - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
    const det =
      (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) -
      (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        let v: number;
        if (Math.abs(det) < 1e-9) v = Math.max(P[0][2], P[1][2], P[2][2]);
        else {
          const px = x + 0.5,
            py = y + 0.5;
          const a =
            ((P[1][0] - px) * (P[2][1] - py) -
              (P[2][0] - px) * (P[1][1] - py)) /
            det;
          const b =
            ((P[2][0] - px) * (P[0][1] - py) -
              (P[0][0] - px) * (P[2][1] - py)) /
            det;
          const c = 1 - a - b;
          if (a < -0.05 || b < -0.05 || c < -0.05) continue;
          v = a * P[0][2] + b * P[1][2] + c * P[2][2];
        }
        if (v > near[y * N + x]) near[y * N + x] = v;
      }
  }
  const blur = (a: Float32Array, r: number) => {
    const out = new Float32Array(N * N);
    for (let pass = 0; pass < 2; pass++) {
      const src = pass ? out.slice() : a;
      for (let y = 0; y < N; y++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const i = pass
            ? Math.min(N - 1, Math.max(0, k)) * N + y
            : y * N + Math.min(N - 1, Math.max(0, k));
          s += src[i];
        }
        for (let x = 0; x < N; x++) {
          const at = pass ? x * N + y : y * N + x;
          out[at] = s / (2 * r + 1);
          const add = Math.min(N - 1, x + r + 1),
            sub = Math.max(0, x - r);
          s += pass
            ? src[add * N + y] - src[sub * N + y]
            : src[y * N + add] - src[y * N + sub];
        }
      }
    }
    return out;
  };
  let b = near;
  const br = Math.max(1, Math.round(soft / cell / 2));
  for (let k = 0; k < 3; k++) b = blur(b, br);
  // as the page's texture holds it: a byte of opacity
  const a = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++)
    a[i] = Math.round(255 * Math.min(1, b[i] * 1.6) * strength) / 255;
  return { n: N, cell, S, y: minY - R * 0.003, a };
}

// ---- the look's frame (studio.js `setupLook`, the parts the CPU sheet draws)
type LookFrame = {
  R: number;
  minY: number;
  upM: V3;
  qUp: Q;
  keyModel: V3;
  soft: number;
  /** Corners of the mat shadow's sheet, model axes (framing of views from above). */
  framePts: Float64Array | null;
  /** The contact shadow under the model, in the up frame. */
  contact: ContactGrid | null;
  /** The direction the mat's shadow is cast along (model axes): the key's, or the stated
   *  shadow length's (the key's side kept, its elevation for the mat only); null: no shadow. */
  matDir: V3 | null;
};

function lookFrame(model: Model, L: Look, keyWorld: V3 | null): LookFrame {
  const upM = unit(L.up || [0, 1, 0]);
  const qUp = qFromTo([0, 1, 0], upM);
  const qi = qInv(qUp);
  const n = model.pts.length / 3;
  const p = new Float64Array(n * 3);
  let R = 0,
    minY = Infinity;
  for (let i = 0; i < n; i++) {
    const v = qRot(qi, [
      model.pts[i * 3],
      model.pts[i * 3 + 1],
      model.pts[i * 3 + 2],
    ]);
    p.set(v, i * 3);
    R = Math.max(R, Math.hypot(v[0], v[1], v[2]));
    minY = Math.min(minY, v[1]);
  }
  R = Math.max(R, 1e-3);
  const soft = Math.max(1e-4, (L.soft_mm ?? 2.5) / 1000);
  const keyModel = keyWorld ?? unit(L.dir || [-0.45, 0.8, 0.45]);
  let framePts: Float64Array | null = null;
  let d = qRot(qi, keyModel);
  if (L.shadow_length !== undefined) {
    let hx = d[0],
      hz = d[2];
    const hl = Math.sqrt(hx * hx + hz * hz);
    if (hl * hl < 1e-9) {
      hx = 1;
      hz = 0;
    } else {
      hx /= hl;
      hz /= hl;
    }
    const el = Math.atan2(1, Math.max(1e-3, L.shadow_length));
    d = [hx * Math.cos(el), Math.sin(el), hz * Math.cos(el)];
  }
  const matDir = d[1] > 0.02 ? qRot(qUp, unit(d)) : null;
  if (L.ground && L.shadows !== false && d[1] > 0.02) {
    const dn = unit(d);
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const t = (p[i * 3 + 1] - minY) / dn[1];
      const px = p[i * 3] - dn[0] * t,
        pz = p[i * 3 + 2] - dn[2] * t;
      x0 = Math.min(x0, px, p[i * 3]);
      x1 = Math.max(x1, px, p[i * 3]);
      z0 = Math.min(z0, pz, p[i * 3 + 2]);
      z1 = Math.max(z1, pz, p[i * 3 + 2]);
    }
    const m = soft * 4;
    x0 -= m;
    x1 += m;
    z0 -= m;
    z1 += m;
    const cell = Math.max(soft / 4, Math.max(x1 - x0, z1 - z0) / 2048);
    x1 = x0 + Math.max(8, Math.ceil((x1 - x0) / cell)) * cell;
    z1 = z0 + Math.max(8, Math.ceil((z1 - z0) / cell)) * cell;
    const y = minY - R * 0.0045;
    framePts = new Float64Array(12);
    [
      [x0, y, z0],
      [x1, y, z0],
      [x0, y, z1],
      [x1, y, z1],
    ].forEach((c, i) => framePts!.set(qRot(qUp, c.map(Math.fround)), i * 3));
  }
  const contact =
    L.ground && L.shadows !== false && (L.contact ?? 0.6) > 0
      ? contactGrid(p, R, minY, L.contact ?? 0.6, soft, L.contact_mm)
      : null;
  return { R, minY, upM, qUp, keyModel, soft, framePts, contact, matDir };
}

// ---- framing (studio.js `turnedBounds`, `fitMpp`)
function turnedBounds(
  model: Model,
  q: Q,
  focus: Req["focus"],
  look: LookFrame | null,
) {
  const b = {
    x0: Infinity,
    x1: -Infinity,
    y0: Infinity,
    y1: -Infinity,
    z0: Infinity,
    z1: -Infinity,
  };
  const p = model.pts;
  for (let i = 0; i < p.length; i += 3) {
    const v = qRot(q, [p[i], p[i + 1], p[i + 2]]).map(Math.fround);
    if (v[2] < b.z0) b.z0 = v[2];
    if (v[2] > b.z1) b.z1 = v[2];
    if (!focus) {
      if (v[0] < b.x0) b.x0 = v[0];
      if (v[0] > b.x1) b.x1 = v[0];
      if (v[1] < b.y0) b.y0 = v[1];
      if (v[1] > b.y1) b.y1 = v[1];
    }
  }
  if (!focus && look && look.framePts && qRot(q, look.upM)[2] > 0.17) {
    const f = look.framePts;
    for (let i = 0; i < f.length; i += 3) {
      const v = qRot(q, [f[i], f[i + 1], f[i + 2]]);
      if (v[0] < b.x0) b.x0 = v[0];
      if (v[0] > b.x1) b.x1 = v[0];
      if (v[1] < b.y0) b.y0 = v[1];
      if (v[1] > b.y1) b.y1 = v[1];
    }
  }
  if (focus) {
    const c = model.center;
    for (let i = 0; i < 8; i++) {
      const v = qRot(q, [
        (i & 1 ? focus.max[0] : focus.min[0]) - c[0],
        (i & 2 ? focus.max[1] : focus.min[1]) - c[1],
        (i & 4 ? focus.max[2] : focus.min[2]) - c[2],
      ]);
      if (v[0] < b.x0) b.x0 = v[0];
      if (v[0] > b.x1) b.x1 = v[0];
      if (v[1] < b.y0) b.y0 = v[1];
      if (v[1] > b.y1) b.y1 = v[1];
    }
  }
  return b;
}
function fitMpp(
  model: Model,
  q: Q,
  w: number,
  h: number,
  focus: Req["focus"],
  look: LookFrame | null,
): number {
  const b = turnedBounds(model, q, focus, look);
  const ew = Math.max(b.x1 - b.x0, 1e-6),
    eh = Math.max(b.y1 - b.y0, 1e-6);
  const f = focus as { margin?: number } | null;
  const m = f && f.margin !== undefined ? f.margin / 2 : MARGIN;
  return Math.max(eh / h, ew / w) / (1 - 2 * m);
}

/** Column-major ortho projection times the view (camera at (0, 0, cz) looking down -z). */
function orthoViewProj(
  l: number,
  r: number,
  t: number,
  b: number,
  n: number,
  f: number,
  cz: number,
): Float64Array {
  const P = new Float64Array(16);
  P[0] = 2 / (r - l);
  P[5] = 2 / (t - b);
  P[10] = -2 / (f - n);
  P[12] = -(r + l) / (r - l);
  P[13] = -(t + b) / (t - b);
  P[14] = -(f + n) / (f - n);
  P[15] = 1;
  // times the view: translate by -cz along z
  P[14] = P[10] * -cz + P[14];
  return P;
}

/** A rotation matrix (columns x, y, z) as a quaternion (three's `setFromRotationMatrix`). */
function quatOfBasis(x: V3, y: V3, z: V3): Q {
  const [m11, m21, m31] = x,
    [m12, m22, m32] = y,
    [m13, m23, m33] = z;
  const tr = m11 + m22 + m33;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  }
  if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  }
  if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
  return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
}
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** A picture camera (studio.js `placeCamera`, `view.camera`): the turn and shift that take the
 *  centred model into camera space, and the perspective projection (column-major). */
function pictureCamera(
  model: Model,
  cam3: NonNullable<Req["views"][number]["camera"]>,
  w: number,
  h: number,
): { q: Q; tr: V3; vp: Float64Array } {
  const c = model.center;
  let eye: V3, qc: Q;
  if (cam3.matrix) {
    const m = cam3.matrix;
    eye = [m[12], m[13], m[14]];
    qc = quatOfBasis(
      unit([m[0], m[1], m[2]]),
      unit([m[4], m[5], m[6]]),
      unit([m[8], m[9], m[10]]),
    );
  } else {
    const target: V3 = cam3.target ? (cam3.target.slice(0, 3) as V3) : c;
    if (cam3.position) eye = cam3.position.slice(0, 3) as V3;
    else {
      const az = ((cam3.az || 0) * Math.PI) / 180,
        el = ((cam3.el || 0) * Math.PI) / 180;
      const d = cam3.distance ?? 1;
      eye = [
        target[0] + Math.sin(az) * Math.cos(el) * d,
        target[1] + Math.sin(el) * d,
        target[2] + Math.cos(az) * Math.cos(el) * d,
      ];
    }
    let z: V3 = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
    z = dot3(z, z) === 0 ? [0, 0, 1] : unit(z);
    const up: V3 = Math.abs(z[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
    let x = cross3(up, z);
    if (dot3(x, x) === 0) {
      z = unit([z[0] + 1e-4, z[1], z[2]]);
      x = cross3(up, z);
    }
    x = unit(x);
    const y = cross3(z, x);
    qc = quatOfBasis(x, y, z);
    const roll = (cam3 as { roll?: number }).roll;
    if (roll) qc = qMul(qc, qAxis([0, 0, 1], (roll * Math.PI) / 180));
  }
  const q = qInv(qc);
  const tr = qRot(q, [c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]]);
  // near and far from the model's reach
  let far = 0;
  const p = model.pts;
  for (let i = 0; i < p.length; i += 3)
    far = Math.max(
      far,
      Math.hypot(
        p[i] + c[0] - eye[0],
        p[i + 1] + c[1] - eye[1],
        p[i + 2] + c[2] - eye[2],
      ),
    );
  far = far * 1.5 + 0.01;
  const near = Math.max(far / 20000, 1e-4);
  let P: Float64Array;
  if (cam3.projection) P = Float64Array.from(cam3.projection);
  else {
    const top = near * Math.tan(((cam3.fov ?? 40) * Math.PI) / 360);
    const height = 2 * top,
      width = (w / h) * height;
    P = new Float64Array(16);
    P[0] = (2 * near) / width;
    P[5] = (2 * near) / height;
    P[10] = -(far + near) / (far - near);
    P[11] = -1;
    P[14] = (-2 * far * near) / (far - near);
  }
  return { q, tr, vp: P };
}

type LightOut = { dir: V3; col: V3; shadow: boolean };
type ViewLights = { lights: LightOut[]; up: V3; sky: V3; ground: V3 };

/** The lit params of one view (shade.rs `Lit::parse`). */
function paramsOf(o: {
  bg: V3;
  roughness: number;
  up: V3;
  sky: V3;
  ground: V3;
  tone: number;
  samples: number;
  tanCone: number;
  dist: number;
  bias: number;
  mat: { p: V3; n: V3; op: number } | null;
  lights: LightOut[];
}): Float64Array {
  const ec = hexRgb(EDGE);
  const head = [
    ...o.bg,
    o.roughness,
    0,
    ...o.up,
    ...o.sky,
    ...o.ground,
    o.tone,
    o.lights.length,
    o.samples,
    o.tanCone,
    o.dist,
    o.bias,
    o.mat ? 1 : 0,
    ...(o.mat ? o.mat.p : [0, 0, 0]),
    ...(o.mat ? o.mat.n : [0, 1, 0]),
    o.mat ? o.mat.op : 0,
    0.55,
    ...ec,
    ENCODED_RESOLVE ? 1 : 0,
  ];
  const ls = o.lights.flatMap((l) => [...l.dir, ...l.col, l.shadow ? 1 : 0]);
  return Float64Array.from([...head, ...ls]);
}

const scale3 = (c: V3, k: number): V3 => [c[0] * k, c[1] * k, c[2] * k];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** A probe colour ("#rrggbb", "#rgb" or [r, g, b] 0..1, sRGB) in linear light (three's Color). */
const colourLin = (c: string | number[]): V3 =>
  Array.isArray(c) ? linRgb(c) : linHex(c);

/** The probe's inputs in its own frame: the view's lights and up turned so `n` is +z. */
function probeInput(
  lt: ViewLights,
  n: V3,
  colour: V3,
  roughness: number,
  metalness: number,
  env: number,
  envData: Float32Array,
  tone: number,
): ProbeInput {
  const fr = probeFrame(n);
  // probe frame to the surround's space: the frame's rows as columns (the studio surround is
  // in world axes)
  const envRot = [
    fr[0][0],
    fr[1][0],
    fr[2][0],
    fr[0][1],
    fr[1][1],
    fr[2][1],
    fr[0][2],
    fr[1][2],
    fr[2][2],
  ];
  return {
    lights: lt.lights.map((l) => ({ dir: rowsTimes(fr, l.dir), col: l.col })),
    up: rowsTimes(fr, lt.up),
    sky: lt.sky,
    ground: lt.ground,
    colour,
    roughness,
    metalness,
    env: envData.length ? env : 0,
    envData,
    envRot,
    tone,
  };
}

const PROBE_POS = Float64Array.from([
  -2, -2, 0, 2, -2, 0, 2, 2, 0, -2, -2, 0, 2, 2, 0, -2, 2, 0,
]);
const PROBE_TRI = Uint32Array.from([0, 1, 2, 3, 4, 5]);
const PROBE_NRM = Float64Array.from([
  0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
]);
// orthographic, looking down -z over x, y in -1..1: the eye ray is exactly (0, 0, -1)
const PROBE_VP = Float64Array.from([
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -0.5, 0, 0, 0, 0, 1,
]);

/** One probe drawn by the renderer: a 4 x 4 picture of the square, its pixel (1, 1). */
export function cpuProbe(raster: RasterKernels, p: ProbeInput): V3 {
  const extra = new Float64Array(EXTRA);
  extra[1] = -1;
  for (let i = 0; i < 9; i++) extra[5 + i] = p.envRot[i];
  extra[14] = p.env > 0 ? 1 : 0;
  const s: LitScene = {
    pos: PROBE_POS,
    tri: PROBE_TRI,
    nrm: PROBE_NRM,
    col: new Float64Array(6),
    lines: new Float64Array(0),
    viewProj: PROBE_VP,
    params: paramsOf({
      bg: [0, 0, 0],
      roughness: 0.85,
      up: p.up,
      sky: p.sky,
      ground: p.ground,
      tone: p.tone,
      samples: 0,
      tanCone: 0,
      dist: 0,
      bias: 0,
      mat: null,
      lights: p.lights.map((l) => ({ dir: l.dir, col: l.col, shadow: false })),
    }),
    tree: null,
    surface: {
      uv: new Float64Array(0),
      tan: new Float64Array(0),
      matOf: new Uint32Array(0),
      mats: Float64Array.from([
        2,
        ...p.colour,
        p.roughness,
        p.metalness,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        p.env,
        0,
      ]),
      extra,
      maps: [EMPTY_U8, EMPTY_U8, EMPTY_U8, EMPTY_U8],
      env: p.env > 0 ? p.envData : new Float32Array(0),
      contact: new Float32Array(0),
    },
  };
  const { rgba } = raster.shade(s, 4, 4, { threads: 1 });
  const i = (1 * 4 + 1) * 4;
  return [rgba[i], rgba[i + 1], rgba[i + 2]];
}
const linRgb = (c: number[]): V3 => [
  srgbToLinear(c[0]),
  srgbToLinear(c[1]),
  srgbToLinear(c[2]),
];

/** pbr.rs `EXTRA` (and 17 numbers per material, `PER_MAT`). */
const EXTRA = 37;
const EMPTY_U8 = new Uint8Array(0);

type SurfacePlan = {
  /** Material indices that are see-through. */
  glass: Set<number>;
  /** A stated cut-out (alpha test): the shadow rays test it. */
  cut: boolean;
  /** A stated surround keeps only the key light. */
  keyOnly: boolean;
  /** The prefiltered surround, or empty. */
  envData: Float32Array;
  /**
   * The textured mode's own studio as the scene's surround (studio.js `scene.environment`), at
   * the look's environment times the exposures: the probes' surround strength before their own
   * material's; 0 without it.
   */
  sceneEnv: number;
  /** `tr`: the shift after the turn (a picture camera), else none. */
  scene(model: Model, q: Q, look: LookFrame | null, tr?: V3): SurfaceScene;
};

/** A map as RGBA rows (decoded once per sheet). */
function rgbaOf(
  png: Uint8Array,
  what: string,
): { w: number; h: number; d: Uint8Array } {
  const p = decodePNG(png) as unknown as {
    width: number;
    height: number;
    data: Uint8Array;
  };
  const d = new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength);
  if (d.length !== p.width * p.height * 4)
    throw new Error(
      `look: the ${what} map did not decode to RGBA (${p.width} x ${p.height})`,
    );
  return { w: p.width, h: p.height, d };
}

/**
 * What the sheet needs beyond B3's lit pass: maps, materials, a surround, the contact shadow.
 * Null when it needs none of them (the lit pass as before).
 */
function surfaceOf(
  req: Req,
  L: Look | null,
  ex: number,
  raster: RasterKernels,
  opt: { threads?: number },
): SurfacePlan | null {
  const tex = req.texture ?? null;
  const ml = req.materials ?? null;
  const stated = req.environment ?? null;
  const wantsContact =
    !!L && !!L.ground && L.shadows !== false && (L.contact ?? 0.6) > 0;
  const pane = !ml && !empty(req.glass);
  // detail maps (studio.js withDetail): the normal map, and the occlusion only from the R channel
  const det = !tex && req.detail ? req.detail : null;
  const gs = glbSurface(req);
  if (!tex && !ml && !stated && !wantsContact && !pane && !det && !gs)
    return null;
  const glass = new Set<number>();
  let glbAlpha = -1,
    glbOcclusion = 0;
  const reflectEx = ex * (stated && L ? (L.exposure ?? 1) : 1);
  const sceneEnv = L ? (L.environment ?? 1) * (L.exposure ?? 1) : 1;
  // the materials table: 0 the sheet's own (textured, clay or colours), then the list
  const mats: number[] = [];
  const maps: [Uint8Array, Uint8Array, Uint8Array, Uint8Array] = [
    EMPTY_U8,
    EMPTY_U8,
    EMPTY_U8,
    EMPTY_U8,
  ];
  const sizes = [0, 0, 0, 0, 0, 0, 0, 0];
  let env: EnvKind | null = null;
  if (gs) {
    // the file's materials (glTF core: base colour, metallic-roughness, occlusion, emissive,
    // normal; clear coat and transmission factors); one set of maps is drawn: the first textured
    // material's, on every material with the same textures; others take their base image's mean
    const pbrOf = (m: any) => m?.pbrMetallicRoughness ?? {};
    const texKey = (m: any) =>
      JSON.stringify([
        pbrOf(m).baseColorTexture?.index,
        pbrOf(m).metallicRoughnessTexture?.index,
        m?.emissiveTexture?.index,
        m?.normalTexture?.index,
        m?.occlusionTexture?.index,
      ]);
    const textured = (m: any) =>
      texKey(m) !==
      JSON.stringify([null, null, null, null, null].map(() => undefined));
    const first = gs.materials.find(textured);
    const setKey = first ? texKey(first) : null;
    if (first) {
      const ims = [
        glbImage(req, gs, pbrOf(first).baseColorTexture?.index),
        glbImage(req, gs, pbrOf(first).metallicRoughnessTexture?.index),
        glbImage(req, gs, first.emissiveTexture?.index),
        glbImage(req, gs, first.normalTexture?.index),
      ];
      const occ = glbImage(req, gs, first.occlusionTexture?.index);
      if (occ) {
        // occlusion is read from R: put it into the metallic-roughness map (white G and B without one)
        const mr = ims[1];
        const w = mr ? mr.width : occ.width,
          h = mr ? mr.height : occ.height;
        const d = mr
          ? Uint8Array.from(mr.rgba)
          : new Uint8Array(w * h * 4).fill(255);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const ox = Math.min(occ.width - 1, Math.floor((x * occ.width) / w));
            const oy = Math.min(
              occ.height - 1,
              Math.floor((y * occ.height) / h),
            );
            d[(y * w + x) * 4] = occ.rgba[(oy * occ.width + ox) * 4];
          }
        ims[1] = { width: w, height: h, rgba: d };
        glbOcclusion = first.occlusionTexture.strength ?? 1;
      } else if (ims[1]) {
        const d = Uint8Array.from(ims[1].rgba);
        for (let i = 0; i < d.length; i += 4) d[i] = 255;
        ims[1] = { ...ims[1], rgba: d };
      }
      ims.forEach((m, k) => {
        if (!m) return;
        maps[k] = m.rgba;
        sizes[k * 2] = m.width;
        sizes[k * 2 + 1] = m.height;
      });
      if (first.alphaMode === "MASK") glbAlpha = first.alphaCutoff ?? 0.5;
    }
    const own = stated ? reflectEx : sceneEnv * ex;
    env = stated ? { kind: "stated", spec: stated } : { kind: "studio" };
    // 0: triangles without a material (three's default: white, roughness 1, metalness 0)
    mats.push(2, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, own, 0);
    for (const m of gs.materials) {
      const p = pbrOf(m);
      const f = p.baseColorFactor ?? [1, 1, 1, 1];
      const inSet = setKey !== null && texKey(m) === setKey;
      let c: V3 = [f[0], f[1], f[2]];
      if (!inSet && p.baseColorTexture) {
        // not in the drawn set: the base image's mean colour (linear) times the factor
        const im = glbImage(req, gs, p.baseColorTexture.index);
        if (im) {
          const sum = [0, 0, 0];
          const n = im.width * im.height;
          for (let i = 0; i < n; i++)
            for (let k = 0; k < 3; k++)
              sum[k] += srgbToLinear(im.rgba[i * 4 + k] / 255);
          c = [c[0] * (sum[0] / n), c[1] * (sum[1] / n), c[2] * (sum[2] / n)];
        }
      }
      const ext = m.extensions ?? {};
      const es = ext.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
      const e = (m.emissiveFactor ?? [0, 0, 0]).map((v: number) => v * es);
      if (inSet && m.emissiveTexture === undefined) e.fill(0);
      const tr = ext.KHR_materials_transmission?.transmissionFactor ?? 0;
      const cc = ext.KHR_materials_clearcoat;
      mats.push(
        inSet ? 1 : 2,
        ...c,
        p.roughnessFactor ?? 1,
        p.metallicFactor ?? 1,
        cc?.clearcoatFactor ?? 0,
        cc?.clearcoatRoughnessFactor ?? 0,
        tr,
        ...(tr > 0 ? c : [0, 0, 0]),
        ...e,
        tr > 0 ? own * 0.5 : own,
        inSet ? 1 : 0,
      );
      if (tr > 0) glass.add(mats.length / 17 - 1);
    }
  } else if (tex) {
    const keys = [
      tex.baseColor,
      tex.metallicRoughness,
      tex.emissive,
      // without a normal map, the height map in its place (a bump, studio.js bumpMap)
      tex.normal ?? tex.height ?? null,
    ];
    const names = ["base colour", "metallic-roughness", "emissive", "normal"];
    keys.forEach((b, k) => {
      if (!b) return;
      const m = rgbaOf(bytesOf(b), names[k]);
      maps[k] = m.d;
      sizes[k * 2] = m.w;
      sizes[k * 2 + 1] = m.h;
    });
    const own = stated
      ? ENV_INTENSITY * reflectEx
      : tex.environment !== false
        ? ENV_INTENSITY * sceneEnv * ex
        : 0;
    env = stated
      ? { kind: "stated", spec: stated }
      : own > 0
        ? { kind: "studio" }
        : null;
    const mr = !!tex.metallicRoughness;
    const em = tex.emissive ? 1 : 0;
    mats.push(1, 1, 1, 1, 1, mr ? 1 : 0, 0, 0, 0, 0, 0, 0, em, em, em, own, 1);
  } else {
    if (det) {
      const n = rgbaOf(bytesOf(det.normal), "normal");
      maps[3] = n.d;
      sizes[6] = n.w;
      sizes[7] = n.h;
      if (det.metallicRoughness && det.occlusion > 0) {
        // the map read only for its occlusion: roughness and metalness left as they are
        const m = rgbaOf(bytesOf(det.metallicRoughness), "metallic-roughness");
        const d = Uint8Array.from(m.d);
        for (let i = 0; i < d.length; i += 4) d[i + 1] = d[i + 2] = 255;
        maps[1] = d;
        sizes[2] = m.w;
        sizes[3] = m.h;
      }
    }
    // clay or colours: the triangle's colour; a stated surround reaches it at strength 1
    mats.push(
      0,
      0,
      0,
      0,
      0.85,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      stated ? reflectEx : 0,
      det ? 1 : 0,
    );
    if (stated) env = { kind: "stated", spec: stated };
  }
  if (ml) {
    if (!env) env = { kind: "reflect" };
    ml.list.forEach((w, i) => {
      const see = w.transmission > 0;
      if (see) glass.add(i + 1);
      const tint = see ? linRgb(w.tint ?? w.colour) : ([0, 0, 0] as V3);
      const colour = see ? scale3(tint, w.transmission) : linRgb(w.colour);
      const e = w.emissive
        ? scale3(linRgb(w.emissive), w.emissiveStrength)
        : [0, 0, 0];
      mats.push(
        2,
        ...colour,
        w.roughness,
        w.metallic,
        w.clearcoat,
        w.clearcoatRoughness,
        see ? w.transmission : 0,
        ...tint,
        ...e,
        (see ? ml.reflect * 0.5 : ml.reflect) * reflectEx,
        det ? 1 : 0,
      );
    });
  }
  if (pane) {
    // glass regions (studio.js): a transparent standard material at opacity 0.28 (0.22 in its own
    // colour), roughness 0.15, the surround at 1.5 times; it casts a shadow as the page's does
    const op = req.useColors && req.faceColors && !tex ? 0.22 : 0.28;
    const envAt =
      env && env.kind === "stated"
        ? (tex ? ENV_INTENSITY : 1) * 1.5 * reflectEx
        : env
          ? ENV_INTENSITY * 1.5 * sceneEnv * ex
          : 0;
    mats.push(
      tex ? 4 : 3,
      1,
      1,
      1,
      0.15,
      0,
      0,
      0,
      1 - op,
      1,
      1,
      1,
      0,
      0,
      0,
      envAt,
      tex ? 1 : 0,
    );
  }
  const envData = env
    ? prefiltered(env, raster, { threads: opt.threads }).env
    : new Float32Array(0);
  const modelSpace = !!stated && stated.space === "model";
  const ownTangents = gs
    ? !!(gs.normals && gs.tangents)
    : !!((tex || det) && req.tangents && req.normals);
  return {
    glass,
    cut: gs ? glbAlpha >= 0 : !!tex && tex.alphaTest !== undefined,
    keyOnly: !!stated && stated.lights === "key",
    envData,
    sceneEnv:
      tex && !stated && tex.environment !== false && env ? sceneEnv * ex : 0,
    scene(model, q, look, tr = [0, 0, 0]) {
      const extra = new Float64Array(EXTRA);
      extra[0] = gs
        ? glbOcclusion
        : tex && tex.metallicRoughness
          ? tex.occlusion || 0
          : det && maps[1].length
            ? det.occlusion
            : 0;
      extra[1] = ownTangents ? 1 : -1;
      extra[2] = ownTangents ? 1 : 0;
      // glTF samplers repeat by default
      extra[3] = (tex && tex.repeat) || gs ? 1 : 0;
      extra[4] = gs
        ? glbAlpha
        : tex && tex.alphaTest !== undefined
          ? tex.alphaTest
          : -1;
      // world to the surround's own space (rows): the model's turn undone in model space
      const qi = modelSpace ? qInv(q) : ([0, 0, 0, 1] as Q);
      for (let j = 0; j < 3; j++) {
        const c = qRot(qi, [j === 0 ? 1 : 0, j === 1 ? 1 : 0, j === 2 ? 1 : 0]);
        for (let i = 0; i < 3; i++) extra[5 + i * 3 + j] = c[i];
      }
      extra[14] = env ? 1 : 0;
      let contact: Float32Array = new Float32Array(0);
      const cg = look && look.contact;
      if (cg) {
        const toWorld = (v: number[]) => qRot(q, qRot(look.qUp, v));
        extra[15] = 1;
        extra[16] = cg.n;
        const o = toWorld([-cg.S / 2, cg.y, cg.S / 2]);
        extra.set([o[0] + tr[0], o[1] + tr[1], o[2] + tr[2]], 17);
        extra.set(toWorld([1, 0, 0]), 20);
        extra.set(toWorld([0, 0, -1]), 23);
        extra[26] = cg.cell;
        contact = cg.a;
      }
      extra.set(sizes, 27);
      // a stated backdrop "surround": the surround itself behind the model, blurred
      const bd = stated && stated.backdrop;
      if (bd && "blur" in bd) extra[35] = 1 + bd.blur;
      // studio.js: bumpScale 1.5 over the height map when there is no normal map
      if (tex && !tex.normal && tex.height) extra[36] = 1.5;
      // the file tangents turn with the model, as the positions and normals do (w kept)
      const tan = new Float64Array(model.tan.length);
      for (let j = 0; j < tan.length; j += 4) {
        tan.set(qRot(q, [model.tan[j], model.tan[j + 1], model.tan[j + 2]]), j);
        tan[j + 3] = model.tan[j + 3];
      }
      return {
        uv: model.uv,
        tan,
        matOf: model.matOf,
        mats: Float64Array.from(mats),
        extra,
        maps,
        env: envData,
        contact,
      };
    },
  };
}

/** A tile's label: its name and turn, or its perspective (studio.js `viewText`). */
function viewText(v: Req["views"][number]): string {
  if (v.camera) return `${v.name}  (perspective ${v.camera.fov || 40} deg)`;
  return `${v.name}  (az ${v.az}, el ${v.el})`;
}

// ---- references and overlay (studio.js `sheet`, package B6c)
type WireRef = NonNullable<WireSheetRequest["reference"]>;
type RefExtra = {
  outlines?: RefOutline[];
  gap?: boolean;
  overlay?: boolean;
  hidden?: "faint" | "off" | "full";
  opacity?: number;
};
/** The reference crop, scaled to the row and mirrored when asked (`referencePixels`). */
export type RefPixels = { rgba: Uint8Array; w: number; h: number };

/** Where the reference crop sits and how big the row is (studio.js `sheet`, `refRow`). */
function refGeometry(ref: WireRef, imgW: number, imgH: number, tile: number) {
  let [cx, cy, cw, ch] = ref.crop || [0, 0, imgW, imgH];
  cx = Math.max(0, Math.min(imgW - 1, cx));
  cy = Math.max(0, Math.min(imgH - 1, cy));
  cw = Math.max(1, Math.min(imgW - cx, cw));
  ch = Math.max(1, Math.min(imgH - cy, ch));
  const H = ref.height || tile;
  const free = Math.min(Math.max((H * cw) / ch, H * 0.5), H * 2.5);
  // at a known scale the crop keeps its own aspect, so pixels map to metres exactly
  const W = Math.round(ref.mpp || ref.view.camera ? (H * cw) / ch : free);
  return { crop: [cx, cy, cw, ch], W, H };
}

/**
 * The reference crop at the row's size, in Node: the picture decoded by sharp and turned by its
 * EXIF orientation (as the page's createImageBitmap), the crop (fractions kept, as drawImage)
 * scaled to W x H by `resampleCropOver` (a Mitchell-Netravali cubic, B = C = 1/3, widened on a
 * downscale, on premultiplied alpha), laid over the band colour where it is see-through and
 * mirrored for `flip`. The page drew it with canvas high-quality smoothing (see the B6c handover
 * for how far the two differ).
 */
export async function referencePixels(req: {
  reference?: WireSheetRequest["reference"];
  tile: number;
}): Promise<RefPixels & { imgW: number; imgH: number }> {
  const ref = req.reference!;
  const { default: sharp } = await import("sharp");
  const src = await sharp(bytesOf(ref.data))
    .rotate()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const imgW = src.info.width,
    imgH = src.info.height;
  const { crop, W, H } = refGeometry(ref, imgW, imgH, req.tile);
  const band = hexRgb(BAND).map((c) => c * 255) as V3;
  const rgba = resampleCropOver(
    new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.byteLength),
    imgW,
    imgH,
    crop,
    W,
    H,
    band,
    !!ref.flip,
  );
  return { rgba, w: W, h: H, imgW, imgH };
}

type RefRow = {
  pixels: Uint8Array;
  crop: number[];
  W: number;
  H: number;
  view: WireView;
  flip: boolean;
  mpp: number | null;
  at: number[] | null;
  overlay: boolean;
  gap: boolean;
  hidden: "faint" | "off" | "full";
  opacity: number | null;
  outlines: RefOutline[];
};

function referenceRow(req: Req): RefRow {
  const ref = req.reference!;
  const px = req.referencePixels as
    (RefPixels & { imgW: number; imgH: number }) | undefined;
  if (!px) throw new Error("look: the reference picture was not decoded");
  const extra = (req.referenceExtra as RefExtra | null | undefined) ?? null;
  const { crop, W, H } = refGeometry(ref, px.imgW, px.imgH, req.tile);
  return {
    pixels: px.rgba,
    crop,
    W,
    H,
    view: ref.view,
    flip: !!ref.flip,
    mpp: ref.mpp || null,
    at: ref.at || null,
    overlay:
      !!(ref.mpp || ref.view.camera) && !(extra && extra.overlay === false),
    gap: !(extra && extra.gap === false),
    hidden: (extra && extra.hidden) || "faint",
    opacity: extra && typeof extra.opacity === "number" ? extra.opacity : null,
    outlines: (extra && extra.outlines) || [],
  };
}

type DrawnView = {
  t: Tile;
  mpp: number | null;
  placed: { n: number; x: number; y: number }[];
  fitOut: FitNumbers[] | null;
  pos: Float64Array;
  tri: Uint32Array;
  lines: Float64Array;
};

const OVERLAY_EDGE: V3 = [255, 216, 74];
const OVERLAY_OUTLINE = [255, 140, 26];

/** The reference row drawn into the sheet: picture, model at its scale, overlay, outlines. */
function referenceRowDraw(
  cv: Canvas,
  row: RefRow,
  req: Req,
  raster: RasterKernels,
  opt: { threads?: number },
  drawView: (
    v: WireView,
    w: number,
    h: number,
    o: { mpp?: number | null; shift?: number[] | null },
  ) => DrawnView,
  tiles: TileRect[],
): { overlay: WireSheet["overlay"]; outlineKey: string[] } {
  const { band, gap } = req;
  const { crop, H, W, view, flip } = row;
  const s = H / crop[3]; // sheet pixels per crop pixel
  const mppD = row.mpp ? row.mpp / s : null;
  label(cv, flip ? "reference (mirrored)" : "reference", 0, 0, W, band, mppD);
  cv.blit(row.pixels, 0, band, W, H);
  tiles.push({ name: "reference", x: 0, y: band, w: W, h: H, mpp: mppD });
  // model at the reference's scale, its centre where the reference says (default: crop centre);
  // a mirrored crop is drawn right to left, so the picture pixel is mirrored too
  const shift = row.at
    ? [
        (flip ? W - row.at[0] * s : row.at[0] * s) - W / 2,
        row.at[1] * s - H / 2,
      ]
    : null;
  const v = drawView(view, W, H, { mpp: mppD, shift });
  cv.blit(v.t.rgba, W + gap, band, W, H);
  label(cv, viewText(view), W + gap, 0, W, band, v.mpp);
  tiles.push({
    name: view.name,
    az: view.az,
    el: view.el,
    x: W + gap,
    y: band,
    w: W,
    h: H,
    mpp: v.mpp,
    marks: v.placed,
    ...(v.fitOut ? { fit: v.fitOut } : {}),
  } as TileRect);
  let overlay: WireSheet["overlay"] = null;
  if (row.overlay) {
    // overlay: the reference crop, dimmed, with the model's outline and edges drawn over it
    const ox = 2 * (W + gap);
    const od = row.pixels.slice();
    const over = row.opacity;
    if (over === null)
      for (let i = 0; i < W * H; i++)
        for (let c = 0; c < 3; c++)
          od[i * 4 + c] = Math.round(od[i * 4 + c] * 0.65);
    const triIds = idsOf(raster, v.t, v.pos, v.tri, null, opt.threads);
    const modelMask = Uint8Array.from(triIds, (id) => (id ? 1 : 0));
    // the gap is measured against the picture only when asked (default)
    const refMask = row.gap ? referenceMask(row.pixels, W, H) : null;
    const gr = refMask ? raster.gap(modelMask, refMask, W, H) : null;
    const g = gr && gr.gap ? gr.gap : null;
    const modelOutline = g
      ? gr!.outline
      : row.gap
        ? null
        : raster.outline(modelMask, W, H);
    // feature edges: 1 px lines (as WebGL line segments); near ones in front of the surface
    const edgeTile = (depth: Float64Array | null) => {
      const lt: Tile = {
        rgba: new Uint8Array(W * H * 4),
        w: W,
        h: H,
        vp: v.t.vp,
      };
      drawLines(lt, v.lines, [255, 255, 255], 1, depth);
      return lt.rgba;
    };
    const lp = edgeTile(null);
    const vis =
      row.hidden !== "full"
        ? edgeTile(surfaceDepth(v.t, v.pos, v.tri, triIds))
        : null;
    if (over !== null) {
      const ours = v.t.rgba;
      for (let i = 0; i < W * H; i++)
        if (modelMask[i])
          for (let c = 0; c < 3; c++)
            od[i * 4 + c] = Math.round(
              od[i * 4 + c] * (1 - over) + ours[i * 4 + c] * over,
            );
    } else
      for (let i = 0; i < W * H; i++) {
        if (!lp[i * 4]) continue;
        const near = !vis || vis[i * 4] > 0;
        if (!near && row.hidden === "off") continue;
        // far side: faint (a third of the line colour over the picture)
        const k = near ? 1 : 0.3;
        for (let c = 0; c < 3; c++)
          od[i * 4 + c] = Math.round(
            od[i * 4 + c] * (1 - k) + OVERLAY_EDGE[c] * k,
          );
      }
    if (modelOutline)
      for (let i = 0; i < W * H; i++)
        if (modelOutline[i])
          for (let c = 0; c < 3; c++) od[i * 4 + c] = OVERLAY_OUTLINE[c];
    cv.blit(od, ox, band, W, H);
    if (g) {
      const whole: Tile = { rgba: cv.rgba, w: cv.w, h: cv.h, vp: v.t.vp };
      ring(whole, ox + g.x, band + g.y, 16, 3, FAULT);
      overlay = {
        gapPx: g.px / s,
        at: [crop[0] + (flip ? W - g.x : g.x) / s, crop[1] + g.y / s],
        on: g.onModel ? "model" : "reference",
      };
    }
    label(
      cv,
      g
        ? `overlay${over !== null ? ` (ours at ${Math.round(over * 100)} %)` : ""}: largest gap ${(g.px / s).toFixed(1)} px`
        : row.gap
          ? "overlay: no outline found"
          : "overlay: model outline (orange) over the picture",
      ox,
      0,
      W,
      band,
      mppD,
    );
    tiles.push({ name: "overlay", x: ox, y: band, w: W, h: H, mpp: mppD });
  }
  let outlineKey: string[] = [];
  if (row.outlines.length) {
    const n = row.overlay ? 3 : 2;
    const dropped = new Map<number, string>();
    for (let i = 0; i < n; i++) {
      const x = i * (W + gap);
      const t: Tile = {
        rgba: cv.extract(x, band, W, H),
        w: W,
        h: H,
        vp: v.t.vp,
      };
      drawOutlines(t, row.outlines, s, flip, dropped);
      cv.blit(t.rgba, x, band, W, H);
    }
    outlineKey = [...dropped].map(([k, val]) => `${k} ${val}`);
    if (outlineKey.length) {
      const keyH = band;
      const cap = Math.round(band * CAP_SHARE);
      let text = fontSafe(`labels: ${outlineKey.join(",  ")}`);
      const maxW = n * W + (n - 1) * gap - 20;
      const width = (x: string) => vfontWidth(x, { weight: 0.35 }) * cap;
      while (text.length > 10 && width(text) > maxW)
        text = `${text.slice(0, -4)}...`;
      cv.text(
        text,
        10,
        Math.round(band + H + keyH / 2 + cap / 2),
        cap,
        hexRgb(LABEL),
        "left",
      );
    }
  }
  return { overlay, outlineKey };
}

/** One sheet on the CPU renderer. Call only when `cpuUnsupported(req)` is null. */
export function cpuSheet(
  req: Req,
  raster: RasterKernels,
  opt: { threads?: number } = {},
): WireSheet {
  const { tile, band, gap, columns: cols, views } = req;
  const model = buildModel(req);
  const L = req.look ?? null;
  const light = req.light ?? null;
  const k0 = light && light.key ? light.key : KEY;
  const keyDir = unit(k0);
  const keyWorld = light && light.world ? keyDir : null;
  const look = L ? lookFrame(model, L, keyWorld) : null;
  const ex = req.exposure ?? 1;
  const fillStrength =
    light && light.ratio ? KEY_STRENGTH / light.ratio : FILL_STRENGTH;
  const rest = light && light.ratio ? FILL_STRENGTH / fillStrength : 1;
  let bg = BACKDROP;
  if (L) bg = L.backdrop || L.ground || "#8d9196";
  if (req.surround === "dark") bg = DARK_SURROUND;
  const rows = Math.ceil(views.length / cols);
  const refRow = req.reference ? referenceRow(req) : null;
  // a strip under the reference row for outline labels that found no room beside their outline
  const keyH = refRow && refRow.outlines.length ? band : 0;
  const refW = refRow
    ? refRow.W * (refRow.overlay ? 3 : 2) + gap * (refRow.overlay ? 2 : 1)
    : 0;
  const refH = refRow ? refRow.H + band + gap + keyH : 0;
  const width = Math.max(cols * tile + (cols - 1) * gap, refW);
  const height = refH + rows * (tile + band) + (rows - 1) * gap;
  const cv = new Canvas(width, height);
  cv.rect(0, 0, width, height, hexRgb(BAND));
  let shared: number | null = null;
  if (req.scale && req.scale.mode === "fixed") shared = req.scale.mpp ?? null;
  else if (req.scale && req.scale.mode === "shared") {
    shared = 0;
    for (const v of views)
      if (!v.camera)
        shared = Math.max(
          shared,
          fitMpp(
            model,
            orient(v.az ?? 0, v.el ?? 0),
            tile,
            tile,
            req.focus,
            look,
          ),
        );
    if (!shared) shared = null;
  }
  const tiles: TileRect[] = [];
  const T = model.pts.length / 9;
  const tri = new Uint32Array(T * 3);
  for (let i = 0; i < tri.length; i++) tri[i] = i;
  const surf = surfaceOf(req, L, ex, raster, opt);
  if (
    req.environment &&
    req.environment.backdrop &&
    "colour" in req.environment.backdrop
  )
    bg = req.environment.backdrop.colour;
  const bgLinNow = linHex(bg);
  // see-through triangles cast no shadow
  let solidTri = tri;
  if (surf && surf.glass.size) {
    const keep: number[] = [];
    for (let t = 0; t < T; t++)
      if (!surf.glass.has(model.matOf[t] ?? 0))
        keep.push(t * 3, t * 3 + 1, t * 3 + 2);
    solidTri = Uint32Array.from(keep);
  }
  const fillDir: V3 = unit([k0[0] <= 0 ? 0.8 : -0.8, -0.1, 0.45]);
  const rimDir: V3 = unit([0.2, 0.5, -0.8]);
  // the lights of one view (the model turned by q): the studio's or the look's, exposure applied
  const lightsAt = (q: Q, picture = false): ViewLights => {
    const lights: LightOut[] = [];
    let up: V3 = [0, 1, 0],
      sky: V3 = [1, 1, 1],
      ground: V3 = linHex("#9aa0a8"),
      hemi = 0.55 / rest;
    if (!L) {
      const kd = keyWorld ? qRot(q, keyWorld) : keyDir;
      lights.push({
        dir: kd,
        col: [KEY_STRENGTH, KEY_STRENGTH, KEY_STRENGTH],
        shadow: false,
      });
      lights.push({
        dir: fillDir,
        col: scale3([1, 1, 1], FILL_STRENGTH / rest),
        shadow: false,
      });
      lights.push({
        dir: rimDir,
        col: scale3([1, 1, 1], 0.35 / rest),
        shadow: false,
      });
      lights.push({
        // a picture camera holds the bounce below the camera (studio.js `placeCamera`)
        dir: picture ? [0, -1, 0] : qRot(q, [0, -1, 0]),
        col: scale3([1, 1, 1], BOUNCE_STRENGTH / rest),
        shadow: false,
      });
    } else {
      const lx = L.exposure ?? 1;
      const lf = look!;
      const kd = unit(qRot(q, lf.keyModel));
      const ks = (L.key ?? KEY_STRENGTH) * lx;
      lights.push({
        dir: kd,
        col: scale3(linHex(L.key_colour ?? "#ffffff"), ks),
        shadow: L.shadows !== false,
      });
      if ((L.top ?? 0) > 0)
        lights.push({
          dir: unit(qRot(q, lf.upM)),
          col: scale3([1, 1, 1], L.top! * lx),
          shadow: false,
        });
      lights.push({
        dir: fillDir,
        col: scale3([1, 1, 1], (L.fill ?? 0.25) * lx),
        shadow: false,
      });
      lights.push({
        dir: rimDir,
        col: scale3([1, 1, 1], (L.rim ?? 0.2) * lx),
        shadow: false,
      });
      up = unit(qRot(q, lf.upM));
      sky = linHex(L.sky ?? "#ffffff");
      ground = linHex(L.underside ?? "#2a2e34");
      hemi = (L.ambient ?? 0.55) * lx;
    }
    // a stated surround is the soft light: only the key stays
    if (surf && surf.keyOnly) {
      lights.splice(1);
      hemi = 0;
    }
    for (const l of lights) l.col = scale3(l.col, ex);
    hemi *= ex;
    return { lights, up, sky: scale3(sky, hemi), ground: scale3(ground, hemi) };
  };
  const regionOf = req.regions ? u32(req.regions) : null;
  const marks = req.marks ?? {};
  const faults = req.faults ?? [];
  const fitIn = (req as { fit?: { ids: number[] }[] }).fit ?? null;
  // lines the page draws into the picture: hard edges and seams (model coordinates, centred)
  let hardSegs: Float64Array | null = null;
  if ((req.edges === "hard" || req.edges === "both") && req.hardEdges) {
    const he = u32(req.hardEdges);
    const p = f32(req.positions);
    hardSegs = new Float64Array(he.length * 3);
    for (let i = 0; i < he.length; i++)
      for (let k = 0; k < 3; k++)
        hardSegs[i * 3 + k] = Math.fround(p[he[i] * 3 + k] - model.center[k]);
  }
  let seamSegs: Float64Array | null = null;
  if (req.seams) {
    const sp = f32(req.seams);
    seamSegs = new Float64Array(sp.length);
    for (let i = 0; i < sp.length; i++)
      seamSegs[i] = Math.fround(sp[i] - model.center[i % 3]);
  }
  // fault triangles, their edges (every edge: EdgesGeometry at 0 degrees) and centres
  const faultTris: number[] = [];
  const faultCentres: { n: number; at: V3 }[] = [];
  for (const f of faults) {
    const c: V3 = [0, 0, 0];
    for (const t of f.tris) {
      faultTris.push(t);
      for (let k = 0; k < 9; k++) c[k % 3] += model.pts[t * 9 + k];
    }
    const k = 1 / Math.max(1, f.tris.length * 3);
    faultCentres.push({ n: f.n, at: [c[0] * k, c[1] * k, c[2] * k] });
  }
  let faultEdges: Float64Array | null = null;
  if (faultTris.length) {
    const fp = new Float64Array(faultTris.length * 9);
    faultTris.forEach((t, i) =>
      fp.set(model.pts.subarray(t * 9, t * 9 + 9), i * 9),
    );
    faultEdges = creaseLines(fp, 0);
  }
  const turn = (q: Q, tr: V3, a: ArrayLike<number>) => {
    const o = new Float64Array(a.length);
    for (let j = 0; j < a.length; j += 3) {
      const v = qRot(q, [a[j], a[j + 1], a[j + 2]]);
      o[j] = v[0] + tr[0];
      o[j + 1] = v[1] + tr[1];
      o[j + 2] = v[2] + tr[2];
    }
    return o;
  };
  // one view drawn at tw x th: `mpp` fixes the orthographic scale, `shift` moves the model's
  // box centre by (dx, dy) pixels in the tile (studio.js `placeCamera`)
  const drawView = (
    view: WireView,
    tw: number,
    th: number,
    vopt: { mpp?: number | null; shift?: number[] | null },
  ) => {
    const cam3 = view.camera ?? null;
    let q: Q, tr: V3, vp: Float64Array, mpp: number | null;
    if (cam3) {
      ({ q, tr, vp } = pictureCamera(model, cam3, tw, th));
      mpp = null;
    } else {
      q = orient(view.az ?? 0, view.el ?? 0);
      tr = [0, 0, 0];
      const b = turnedBounds(model, q, req.focus, look);
      mpp = vopt.mpp || fitMpp(model, q, tw, th, req.focus, look);
      const halfW = (mpp * tw) / 2,
        halfH = (mpp * th) / 2;
      const sx = vopt.shift ? vopt.shift[0] : 0,
        sy = vopt.shift ? vopt.shift[1] : 0;
      const cx = (b.x0 + b.x1) / 2 - sx * mpp,
        cy = (b.y0 + b.y1) / 2 + sy * mpp;
      const depth = Math.max(b.z1 - b.z0, 1e-3);
      vp = orthoViewProj(
        cx - halfW,
        cx + halfW,
        cy + halfH,
        cy - halfH,
        0.01,
        depth * 4 + 1,
        b.z1 + depth + 0.5,
      );
    }
    // the model turned (and, for a picture camera, moved) into camera space
    const pos = turn(q, tr, model.pts);
    const nrm = new Float64Array(model.nrm.length);
    for (let j = 0; j < nrm.length; j += 3)
      nrm.set(qRot(q, [model.nrm[j], model.nrm[j + 1], model.nrm[j + 2]]), j);
    const lines = turn(q, tr, model.lines);
    const lt = lightsAt(q, !!cam3);
    const lights = lt.lights;
    let mat: { p: V3; n: V3; op: number } | null = null;
    let tree: LitScene["tree"] = null;
    let shadowOf: Int32Array | undefined;
    let tanCone = 0,
      dist = 0,
      bias = 0;
    if (L && L.shadows !== false) {
      const lf = look!;
      const bvh = new Bvh(pos, solidTri);
      const d = bvh.data();
      tree = { box: d.box, node: d.node, tv: d.tv };
      // a stated cut-out: the shadow rays test its alpha, so they need each item's triangle
      if (surf && surf.cut)
        shadowOf = Int32Array.from(d.items, (i) => solidTri[i * 3] / 3);
      // the cone: the penumbra (2 x length x tan) is the stated softness where the shadow has
      // been cast across the model's size (2 R), as the page blurs its mat shadow to the
      // softness (B5; B3 reached it at R / 4, 8 times wider, so a hard key was not hard)
      tanCone = Math.min(0.2, Math.max(0.0005, lf.soft / (4 * lf.R)));
      dist = 4 * lf.R;
      bias = Math.max(lf.R * 5e-4, 1e-5);
      if (L.ground) {
        const p0 = qRot(q, qRot(lf.qUp, [0, lf.minY - lf.R * 0.0045, 0]));
        mat = {
          p: [p0[0] + tr[0], p0[1] + tr[1], p0[2] + tr[2]],
          n: unit(qRot(q, lf.upM)),
          op: lf.matDir ? (L.shadow ?? 0.35) : 0,
        };
        // a stated shadow length: the mat reads the shadow of its own direction (the first
        // shadowed light, lit by nothing); the key still shadows the model
        if (L.shadow_length !== undefined && lf.matDir)
          lights.unshift({
            dir: unit(qRot(q, lf.matDir)),
            col: [0, 0, 0],
            shadow: true,
          });
      }
    }
    const params = paramsOf({
      bg: bgLinNow,
      roughness: 0.85,
      up: lt.up,
      sky: lt.sky,
      ground: lt.ground,
      tone: req.tone != null ? req.tone : -1,
      samples: tree ? SHADOW_SAMPLES : 0,
      tanCone,
      dist,
      bias,
      mat,
      lights,
    });
    const s: LitScene = {
      pos,
      tri,
      nrm,
      col: model.col,
      lines,
      viewProj: vp,
      params,
      tree,
      surface: surf ? { ...surf.scene(model, q, look, tr), shadowOf } : null,
    };
    const { rgba } = raster.shade(s, tw, th, { threads: opt.threads });
    const t: Tile = { rgba, w: tw, h: th, vp };
    // hard edges and seams: hidden behind nearer faces (depth plus the faces' polygon offset)
    if (hardSegs || seamSegs) {
      const depth = surfaceDepth(
        t,
        pos,
        tri,
        idsOf(raster, t, pos, tri, null, opt.threads),
      );
      if (hardSegs)
        drawLines(
          t,
          turn(q, tr, hardSegs),
          overlayRgb(HARD),
          1,
          depth,
          0,
          true,
        );
      if (seamSegs)
        drawLines(
          t,
          turn(q, tr, seamSegs),
          overlayRgb(SEAM),
          0.95,
          depth,
          0,
          true,
        );
    }
    // fault triangles: red over the model, seen through it
    if (faultTris.length) {
      fillTriangles(t, pos, tri, faultTris, FAULT, 0.75);
      drawLines(t, turn(q, tr, faultEdges!), FAULT, 1, null);
    }
    const placed: { n: number; x: number; y: number }[] = [];
    let fitOut: FitNumbers[] | null = null;
    if (regionOf && (fitIn || (marks.regions && marks.regions.length))) {
      const rid = Uint32Array.from(regionOf, (r) => r + 1);
      const ids = idsOf(raster, t, pos, tri, rid, opt.threads);
      if (fitIn) fitOut = fitStats(ids, rgba, tw, th, fitIn);
      if (marks.regions && marks.regions.length) {
        const want = new Map(marks.regions.map((m) => [m.region + 1, m.n]));
        for (const sp of regionSpots(ids, tw, want)) {
          markDisc(t, sp.x, sp.y, sp.n);
          placed.push(sp);
        }
      }
    }
    const inTile = (px: number, py: number) =>
      px >= 0 && py >= 0 && px < tw && py < th;
    const at = (p: number[]) =>
      toPixel(
        t,
        Array.from(
          turn(q, tr, [
            p[0] - model.center[0],
            p[1] - model.center[1],
            p[2] - model.center[2],
          ]),
        ),
      );
    // named edges: polylines in the model's coordinates
    for (const e of marks.edges ?? []) {
      const pts = e.points.map(at);
      stroke(
        t,
        pts.map((p) => [p[0], p[1]] as [number, number]),
        3,
        MARK_EDGE,
      );
      const k = Math.floor((pts.length - 1) / 2);
      const mid = pts[k],
        nxt = pts[Math.min(pts.length - 1, k + 1)];
      const mx = (mid[0] + nxt[0]) / 2,
        my = (mid[1] + nxt[1]) / 2;
      if (inTile(mx, my)) {
        markDisc(t, mx, my - 18, e.n);
        placed.push({ n: e.n, x: mx, y: my });
      }
    }
    // landmarks: a cross and a disc
    for (const l of marks.landmarks ?? []) {
      const [px, py] = at(l.at);
      if (!inTile(px, py)) continue;
      stroke(
        t,
        [
          [px - 7, py],
          [px + 7, py],
        ],
        2,
        MARK_EDGE,
      );
      stroke(
        t,
        [
          [px, py - 7],
          [px, py + 7],
        ],
        2,
        MARK_EDGE,
      );
      markDisc(t, px + 16, py - 16, l.n);
      placed.push({ n: l.n, x: px, y: py });
    }
    // faults: numbered red discs beside the red triangles
    for (const f of faultCentres) {
      const [px, py] = toPixel(t, Array.from(turn(q, tr, f.at)));
      if (!inTile(px, py)) continue;
      markDisc(t, px + 18, py - 18, f.n, FAULT);
      placed.push({ n: f.n, x: px, y: py });
    }
    return { t, mpp, placed, fitOut, pos, tri, lines, q, tr };
  };
  // the reference row (studio.js `sheet`): picture, model at its scale, overlay
  let overlayOut: WireSheet["overlay"] = null;
  let outlineKey: string[] = [];
  if (refRow) {
    const r = referenceRowDraw(cv, refRow, req, raster, opt, drawView, tiles);
    overlayOut = r.overlay;
    outlineKey = r.outlineKey;
  }
  for (const [i, view] of views.entries()) {
    const c = i % cols,
      rr = Math.floor(i / cols);
    const x = c * (tile + gap),
      y = refH + rr * (tile + band + gap);
    // a picture camera keeps the picture's shape, centred in its tile
    const cam3 = view.camera ?? null;
    const a3 = cam3 ? (cam3 as { aspect?: number }).aspect : undefined;
    const asp = a3 && a3 > 0 ? a3 : 1;
    const tw = asp >= 1 ? tile : Math.round(tile * asp);
    const th = asp >= 1 ? Math.round(tile / asp) : tile;
    const tx = x + (tile - tw) / 2,
      ty = y + band + (tile - th) / 2;
    const { t, mpp, placed, fitOut } = drawView(view, tw, th, {
      mpp: cam3 ? null : shared,
    });
    const rgba = t.rgba;
    if (asp !== 1) cv.rect(x, y + band, tile, tile, hexRgb(BAND));
    cv.blit(rgba, Math.round(tx), Math.round(ty), tw, th);
    label(
      cv,
      cam3 ? viewText(view) : `${view.name}  (az ${view.az}, el ${view.el})`,
      x,
      y,
      tile,
      band,
      mpp,
    );
    tiles.push({
      name: view.name,
      az: view.az,
      el: view.el,
      x: tx,
      y: ty,
      w: tw,
      h: th,
      mpp,
      marks: placed,
      ...(fitOut ? { fit: fitOut } : {}),
    } as TileRect);
  }
  const statedBg = !!(req.environment && req.environment.backdrop);
  const sb = req.environment && req.environment.backdrop;
  const backdrop =
    sb && "blur" in sb
      ? `the surround, blurred ${sb.blur}`
      : L || req.surround === "dark" || statedBg
        ? bg.toLowerCase()
        : BACKDROP;
  // the look's probes: the model unturned (studio.js resets the model and the rig)
  let values: unknown[] | null = null;
  let probe: V3[] | null = null;
  if (L && look) {
    const lt = lightsAt([0, 0, 0, 1]);
    const envData = surf ? surf.envData : new Float32Array(0);
    const sceneEnv = surf ? surf.sceneEnv : 0;
    const tone = req.tone != null ? req.tone : -1;
    const at = (
      n: V3,
      colour: V3,
      roughness: number,
      metalness: number,
      envMul: number,
    ) =>
      cpuProbe(
        raster,
        probeInput(
          lt,
          n,
          colour,
          roughness,
          metalness,
          sceneEnv * envMul,
          envData,
          tone,
        ),
      );
    if (L.check && L.check.length) {
      const up = look.upM;
      const kd = look.keyModel;
      const kup = dot3(kd, up);
      let side: V3 = [
        kd[0] - up[0] * kup,
        kd[1] - up[1] * kup,
        kd[2] - up[2] * kup,
      ];
      if (dot3(side, side) < 1e-6)
        side = [1 - up[0] * up[0], -up[1] * up[0], -up[2] * up[0]];
      side = unit(side);
      const dirs: [string, V3][] = [
        ["top", up],
        ["lit", side],
        ["far", [-side[0], -side[1], -side[2]]],
        ["under", [-up[0], -up[1], -up[2]]],
      ];
      values = L.check.map((c) => {
        const row: Record<string, unknown> = { colour: c };
        for (const [k, n] of dirs)
          row[k] = lumOf(at(n, colourLin(c), 0.7, 0, ENV_INTENSITY));
        return row;
      });
    }
    const pr = L.probe as
      | {
          normals?: number[][];
          colour?: string | number[];
          roughness?: number;
          metalness?: number;
        }
      | undefined;
    if (pr && pr.normals)
      probe = pr.normals.map((v) =>
        at(
          unit(v as V3),
          colourLin(pr.colour ?? "#ffffff"),
          pr.roughness ?? 1,
          pr.metalness ?? 0,
          1,
        ),
      );
  }
  return {
    png: encodePNG(width, height, cv.rgba),
    width,
    height,
    tiles,
    backdrop,
    values,
    probe,
    overlay: overlayOut,
    outlineKey,
  } as WireSheet;
}
