// Close-up sheets in one call: a model rendered through each picture's own view (a flat view at
// its scale and origin, or a solved perspective camera) at a stated multiple of the picture's
// pixels, in clay with feature edges and in its colours or texture; picture and renders cut into
// the same grid of overlapping tiles and one crop per named part (one per copy of a mirrored
// body), each sheet picture | clay | colour at one scale under a label; an index per picture,
// sheets.json, and findings.json to be filled per sheet (checked by `closeupsCheck`).
// How far the model's silhouette sits off the picture's is measured per picture and per tile and
// stated on the sheets: over the threshold, places there are not measured, shapes are.
// Axes: metres, Y up, nose +Z, the model's left +X. Picture px: x right, y down.
import fs from "node:fs";
import path from "node:path";
import { decode, encodePng, size } from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { fromRegionMesh, type Mesh } from "../look/mesh.ts";
import { Studio, type SheetOptions, type ViewInput } from "../look/sheet.ts";
import type { Basis } from "../ref/campairs.ts";
import { bodyOfRegion } from "../ref/depth.ts";
import { materialLook } from "../soft/rails-paint.ts";
import { lookCameraOf } from "../surface/guide.ts";
import type { MaterialSpec } from "../surface/materials.ts";
import {
  bestShift,
  cutScaled,
  maskBox,
  modelMask,
  pictureForeground,
  rgbOf,
  shareIn,
  silhouetteField,
  silhouetteGap,
  writeIndex,
  writePanels,
  type Box,
  type Rgb,
} from "./closeups-raster.ts";
import {
  closeupsCheck,
  emptyFindings,
  type FindingEntry,
  type FindingsFile,
} from "./closeups-findings.ts";
import { orthoProjector, viewAngles, type V3 } from "./project.ts";

export { closeupsCheck };

/** A picture's view: flat (view name or "az:el", metres per px, picture px of the world origin) or a solved camera. */
export type CloseupCamera =
  | { view: string; mpp: number; origin: [number, number] }
  | { basis: Basis }
  | { store: string };

export type CloseupPicture = {
  /** The view's name: its folder and its label. */
  name: string;
  /** The picture file (PNG, JPEG or WebP). */
  file: string;
  camera: CloseupCamera;
  /** Tiles across and down for this picture (else the spec's grid, tile size or count). */
  grid?: [number, number];
  /** Places the document does not state: boxes in picture px, cropped like parts. */
  extra?: { name: string; box: Box }[];
  /** The picture's outline: a PNG of its size (white inside) or W x H bytes; else found by flood fill. */
  outline?: string | Uint8Array;
  /** Light of this picture's renders (else the spec's). */
  light?: SheetOptions["light"];
  /** Sheet options of this picture's colour render, over the spec's (a look, a light). */
  colourOptions?: Partial<SheetOptions>;
};

/** The model: a look mesh with regions for clay (and parts), and one in colour or texture. */
export type CloseupModel = { clay: Mesh; colour?: Mesh };

export type CloseupsSpec = {
  /** The asset's label on every sheet. */
  asset: string;
  pictures: CloseupPicture[];
  /** Folder: one sub-folder per picture, findings.json and sheets.json at the top. */
  out: string;
  /** Model px per picture px (default 2; raised so the render is at least 700 px tall). */
  scale?: number;
  /** Tiles across and down (default: about `tiles` square tiles over the picture). */
  grid?: [number, number];
  /** Or the real size a tile spans, metres (flat: by the scale; a camera: at the model's median depth). */
  tileSize?: number;
  /** About this many tiles when neither grid nor tile size is given (default 12). */
  tiles?: number;
  /** Share two neighbouring tiles overlap (default 0.25). */
  overlap?: number;
  /** Part crops: every body (true, default), the named bodies, or none (false). */
  parts?: boolean | string[];
  /** Parts smaller than this through the view are left out, picture px (default 8). */
  minPart?: number;
  /** Margin round a part, share of its larger side (default 0.2) plus 6 px. */
  pad?: number;
  /** "tile": each tile's model panels shifted by the local silhouette shift (stated on the sheet). */
  align?: "off" | "tile";
  /** Silhouette median above this (picture px) states "places in this view are not measured" (default 4). */
  threshold?: number;
  /** Panel height on a sheet, px (default 560; small crops are enlarged to at least 360). */
  panelHeight?: number;
  /** Materials for a kernel mesh's `~material` region names. */
  materials?: Record<string, MaterialSpec>;
  /** Light of both renders (default key upper_front_left, ratio 4). */
  light?: SheetOptions["light"];
  /** More sheet options for the colour render only (a look preset, a clay colour...). */
  colourOptions?: Partial<SheetOptions>;
  /**
   * The clay panel also draws the colour model's normal map (a textured model's relief or baked
   * detail) and its occlusion, so grooves that live in the maps show in clay too. Default false:
   * clay is the plain geometry.
   */
  clayDetail?: boolean;
  /** A studio to render with (kept open); else one is started and closed. */
  studio?: { sheet: Studio["sheet"]; close?: () => Promise<void> };
};

export type SheetRecord = {
  view: string;
  kind: "tile" | "part" | "extra";
  /** "tile r0c1", "part pod +x", "extra lamp". */
  id: string;
  label: string;
  /** Picture px: x, y, w, h. */
  box_px: Box;
  /** Model units: a part's box in metres; a tile's span along the picture's axes, metres. */
  box_m:
    | { min: V3; max: V3 }
    | { right: [number, number]; up: [number, number] }
    | { width: number; height: number; depth: number };
  file: string;
  /** Silhouette median in this sheet, picture px (null: no outline in it). */
  gap_px: number | null;
  /** The shift laid on the model panels (align "tile"), picture px. */
  shift_px?: [number, number];
  places_not_measured: boolean | null;
  /** The view lies on the picture but this sheet's silhouette is off over the threshold. */
  off_here?: boolean;
  note?: string;
};

export type ViewRecord = {
  view: string;
  picture: [number, number];
  render: [number, number];
  scale: number;
  camera: string;
  alignment: {
    median_px: number;
    largest_px: number;
    median_m: number;
    largest_m: number;
    at_px: [number, number];
    threshold_px: number;
    places_not_measured: boolean;
  } | null;
  alignment_note: string;
  grid: {
    cols: number;
    rows: number;
    overlap: number;
    area: Box;
    refit: string | null;
    tile_m: number | null;
  };
  tiles: number;
  background_skipped: number;
  parts: number;
  extra: number;
  left_out: string[];
  picture_reused: boolean;
  index: string;
};

export type CloseupsResult = {
  lines: string[];
  views: ViewRecord[];
  sheets: SheetRecord[];
  findings: string;
  sheetsJson: string;
  renders: number;
  seconds: number;
  /** Picture panels read back from the cache of an earlier call. */
  reused: number;
};

export class CloseupsError extends Error {
  constructor(cause: string, retry: string) {
    super(`closeups: ${cause} Try: ${retry}`);
  }
}

// ---------------------------------------------------------------- views

type Proj = {
  perspective: boolean;
  /** Picture px and depth (metres), or null behind the camera. */
  px(p: V3): [number, number, number] | null;
  /** Metres per picture px at a depth. */
  mpp(d: number): number;
  flat?: { view: string; mpp: number; origin: [number, number] };
  basis?: Basis;
};

function projOf(c: CloseupCamera, pic: string): Proj {
  let basis: Basis | null = null;
  if ("store" in c) {
    if (!fs.existsSync(c.store))
      throw new CloseupsError(
        `picture ${pic}: no stored camera at ${c.store}.`,
        '{ "camera": { "basis": {...} } } or fit the camera first',
      );
    basis = (JSON.parse(fs.readFileSync(c.store, "utf8")) as { basis: Basis })
      .basis;
  } else if ("basis" in c) basis = c.basis;
  if (basis) {
    const B = basis;
    return {
      perspective: true,
      basis: B,
      px(p) {
        const v = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
        const d = v[0]! * B.f[0] + v[1]! * B.f[1] + v[2]! * B.f[2];
        if (d <= 1e-9) return null;
        return [
          B.cx + (B.F * (v[0]! * B.r[0] + v[1]! * B.r[1] + v[2]! * B.r[2])) / d,
          B.cy - (B.F * (v[0]! * B.u[0] + v[1]! * B.u[1] + v[2]! * B.u[2])) / d,
          d,
        ];
      },
      mpp: (d) => d / B.F,
    };
  }
  const f = c as { view: string; mpp: number; origin: [number, number] };
  const ang = typeof f.view === "string" ? viewAngles(f.view) : null;
  if (!ang || !(f.mpp > 0) || !Array.isArray(f.origin))
    throw new CloseupsError(
      `picture ${pic}: a flat camera needs view (front, back, left, right, top, bottom or "az:el"), mpp and origin; got ${JSON.stringify(c)}.`,
      '{ "view": "left", "mpp": 0.002, "origin": [512, 400] }',
    );
  const o = orthoProjector(ang[0], ang[1], f.mpp, f.origin, false);
  return {
    perspective: false,
    flat: f,
    px(p) {
      const q = o.px(p);
      return [q[0], q[1], 0];
    },
    mpp: () => f.mpp,
  };
}

// ---------------------------------------------------------------- model

function isRegionMesh(m: unknown): m is RegionMesh {
  return !!m && typeof m === "object" && "triangles" in m && "regions" in m;
}

/** A kernel mesh as the close-ups take it: clay with regions, colour from its materials. */
export function closeupModelOf(
  m: RegionMesh,
  materials: Record<string, MaterialSpec> = {},
  soft?: Uint32Array | number[],
): CloseupModel {
  const clay = fromRegionMesh(m, "clay");
  const colour = fromRegionMesh(m, "clay");
  const look = materialLook(m, materials);
  colour.faceColors = look.faceColors;
  colour.regionMaterials = look.regionMaterials;
  // the document's soft folds (a rails body's rails.soft): smooth in the colour panel's shading
  if (soft) colour.softEdges = soft;
  return { clay, colour };
}

/** The body of a region name: before ":" (or a rounded edge's body), without a "~material". */
function bodyName(region: string): string {
  return bodyOfRegion(region).split("~")[0]!;
}

type Copy = {
  /** "pod", "pod +x". */
  id: string;
  body: string;
  note: string;
  tris: number[];
};

/** Bodies of the model, a mirrored body split into its two copies. */
function bodyCopies(m: Mesh, want: Set<string> | null): Copy[] {
  if (!m.region || !m.regionNames) return [];
  const byBody = new Map<string, number[]>();
  const nb = m.regionNames.map(bodyName);
  for (let t = 0; t < m.indices.length / 3; t++) {
    const b = nb[m.region[t]!]!;
    if (want && !want.has(b)) continue;
    let l = byBody.get(b);
    if (!l) byBody.set(b, (l = []));
    l.push(t);
  }
  const P = m.positions;
  const I = m.indices;
  const out: Copy[] = [];
  for (const [body, tris] of byBody) {
    const plus: number[] = [];
    const minus: number[] = [];
    let mid = 0;
    for (const t of tris) {
      let s = 0;
      for (let k = 0; k < 3; k++) {
        const x = P[3 * I[3 * t + k]!]!;
        s |= x > 1e-6 ? 1 : x < -1e-6 ? 2 : 4;
      }
      if (s === 1) plus.push(t);
      else if (s === 2) minus.push(t);
      else mid++;
    }
    if (!mid && plus.length && minus.length) {
      out.push({ id: `${body} +x`, body, note: "+x copy", tris: plus });
      out.push({ id: `${body} -x`, body, note: "-x copy", tris: minus });
    } else out.push({ id: body, body, note: "", tris });
  }
  return out;
}

// ---------------------------------------------------------------- grid

function gridBoxes(area: Box, cols: number, rows: number, ov: number) {
  const tw = area[2] / (cols - (cols - 1) * ov);
  const th = area[3] / (rows - (rows - 1) * ov);
  const out: { id: string; box: Box }[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      out.push({
        id: `r${r}c${c}`,
        box: [area[0] + c * tw * (1 - ov), area[1] + r * th * (1 - ov), tw, th],
      });
  return { tw, th, out };
}

/** About `n` square tiles over an area. */
function squareGrid(area: Box, n: number): [number, number] {
  const t = Math.sqrt((area[2] * area[3]) / Math.max(1, n));
  return [
    Math.max(1, Math.round(area[2] / t)),
    Math.max(1, Math.round(area[3] / t)),
  ];
}

/** Tiles that span `t` px with overlap: how many fit along a side. */
function countFor(side: number, t: number, ov: number): number {
  if (t >= side) return 1;
  return Math.max(1, Math.ceil((side / t - 1) / (1 - ov) + 1 - 1e-9));
}

// ---------------------------------------------------------------- the call

const f1 = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1));
const f3 = (v: number) => +v.toPrecision(3);
const safe = (s: string) =>
  s
    .replace(/\+/g, "p")
    .replace(/-x$/, "mx")
    .replace(/[^\w.-]+/g, "_");

/**
 * Close-up sheets of a model against its pictures: per picture a grid of tiles and a crop per
 * part, picture | clay | colour at one scale; an index, sheets.json, findings.json; the reply
 * states renders, seconds, sheets and how far the model sits off each picture.
 */
export async function closeups(
  model: CloseupModel | RegionMesh,
  spec: CloseupsSpec,
): Promise<CloseupsResult> {
  const t0 = Date.now();
  const m: CloseupModel = isRegionMesh(model)
    ? closeupModelOf(model, spec.materials)
    : model;
  if (!m.clay || !m.clay.positions)
    throw new CloseupsError(
      "the model has no clay mesh.",
      "closeups({ clay: mesh, colour: colouredMesh }, spec) or a kernel mesh with materials",
    );
  if (!spec.pictures?.length)
    throw new CloseupsError(
      "no pictures given.",
      '{ "pictures": [{ "name": "side", "file": "...", "camera": { "view": "left", "mpp": 0.001, "origin": [400, 300] } }] }',
    );
  const k0 = spec.scale ?? 2;
  if (!(k0 > 0))
    throw new CloseupsError(`scale ${k0} is not above 0.`, '"scale": 2');
  const ov = spec.overlap ?? 0.25;
  if (!(ov >= 0 && ov < 0.9))
    throw new CloseupsError(
      `overlap ${ov} is outside 0..0.9.`,
      '"overlap": 0.25',
    );
  const thr = spec.threshold ?? 4;
  const pad = spec.pad ?? 0.2;
  const ph0 = spec.panelHeight ?? 560;
  const light = spec.light ?? { key: "upper_front_left", ratio: 4 };
  const own = !spec.studio;
  const studio = spec.studio ?? new Studio();
  fs.mkdirSync(spec.out, { recursive: true });
  const colourMesh = m.colour ?? m.clay;
  const colourMode: SheetOptions["mode"] =
    colourMesh.texture || colourMesh.glb
      ? "textured"
      : colourMesh.faceColors
        ? "colors"
        : "clay";
  const clayDetail = !!spec.clayDetail;
  if (clayDetail) {
    if (!colourMesh.texture?.normal)
      throw new CloseupsError(
        "clayDetail needs a colour model with a normal map; this one has none.",
        "closeups({ clay, colour: texturedMesh(mesh, layout, maps) }, { clayDetail: true, ... }) with maps that carry relief or a baked layer",
      );
    if (colourMesh.indices.length !== m.clay.indices.length)
      throw new CloseupsError(
        `clayDetail: the clay model has ${m.clay.indices.length / 3} triangles, the textured one ${colourMesh.indices.length / 3}.`,
        "make both from the same mesh (fromRegionMesh(mesh, 'clay') and texturedMesh(mesh, ...))",
      );
  }
  const wantParts =
    spec.parts === false
      ? null
      : bodyCopies(
          m.clay,
          Array.isArray(spec.parts) ? new Set(spec.parts) : null,
        );
  const views: ViewRecord[] = [];
  const sheets: SheetRecord[] = [];
  let renders = 0;
  let reused = 0;
  try {
    for (const pic of spec.pictures) {
      if (!pic.name || !pic.file || !pic.camera)
        throw new CloseupsError(
          `a picture needs name, file and camera; got ${JSON.stringify({ name: pic.name, file: pic.file })}.`,
          '{ "name": "side", "file": "...", "camera": {...} }',
        );
      if (!fs.existsSync(pic.file))
        throw new CloseupsError(
          `picture ${pic.name}: no file at ${pic.file}.`,
          "the path of the picture file",
        );
      const r = await oneView(pic);
      views.push(r);
    }
  } finally {
    if (own) await studio.close?.();
  }

  async function oneView(pic: CloseupPicture): Promise<ViewRecord> {
    const dir = path.join(spec.out, pic.name);
    fs.mkdirSync(dir, { recursive: true });
    const { width: W, height: H } = await size(pic.file);
    const proj = projOf(pic.camera, pic.name);
    let k = k0;
    if (H * k < 700) k = 700 / H;
    // the browser's canvas: at most 8192 px a side
    k = Math.min(k, 8192 / Math.max(W, H));
    const tile = Math.max(700, Math.round(H * k));
    // the camera through the studio
    let view: ViewInput;
    let refExtra: Record<string, unknown> = {};
    // median depth of the model through the camera (perspective) for metres per px
    const P = m.clay.positions;
    const depths: number[] = [];
    for (let i = 0; i < P.length; i += 3) {
      const q = proj.px([P[i]!, P[i + 1]!, P[i + 2]!]);
      if (q && proj.perspective) depths.push(q[2]);
    }
    depths.sort((a, b) => a - b);
    const dMed = depths.length ? depths[depths.length >> 1]! : 1;
    if (proj.basis) {
      const far = depths.length ? depths[depths.length - 1]! : 1;
      const c = lookCameraOf(proj.basis, W, H, Math.max(1e-3, far * 0.5));
      view = {
        name: pic.name,
        camera: {
          fov: c.fov,
          matrix: c.matrix,
          projection: c.projection,
          aspect: c.aspect,
        },
      };
    } else {
      const f = proj.flat!;
      const a = viewAngles(f.view)!;
      view = `${a[0]}:${a[1]}`;
      refExtra = { mpp: f.mpp, origin: f.origin };
    }
    const reference = {
      file: pic.file,
      view,
      overlay: false,
      gap: false,
      ...refExtra,
    };
    const shot = async (mesh: Mesh, o: SheetOptions) => {
      const s = await studio.sheet(mesh, {
        ...o,
        tile,
        views: [],
        reference: reference as SheetOptions["reference"],
      });
      renders++;
      const all = rgbOf(await decode(s.png));
      const cut = (t: { x: number; y: number; w: number; h: number }): Rgb => {
        const d = new Uint8Array(t.w * t.h * 3);
        for (let y = 0; y < t.h; y++)
          d.set(
            all.data.subarray(
              3 * ((t.y + y) * all.width + t.x),
              3 * ((t.y + y) * all.width + t.x + t.w),
            ),
            3 * y * t.w,
          );
        return { width: t.w, height: t.h, data: d };
      };
      const ref = s.tiles.find((t) => t.name === "reference");
      const mod = s.tiles.find(
        (t) => t.name !== "reference" && t.name !== "overlay",
      );
      if (!ref || !mod)
        throw new CloseupsError(
          `picture ${pic.name}: the studio gave no reference or model tile.`,
          "check the camera and the picture file",
        );
      return { ref: cut(ref), model: cut(mod) };
    };
    const clayShot = await shot(
      clayDetail ? { ...m.clay, texture: colourMesh.texture } : m.clay,
      {
        mode: "clay",
        edges: "feature",
        light: pic.light ?? light,
        ...(clayDetail ? { detail: { occlusion: 0.6 } } : {}),
      },
    );
    const colShot = await shot(colourMesh, {
      mode: colourMode,
      edges: false,
      light: pic.light ?? light,
      ...(spec.colourOptions ?? {}),
      ...(pic.colourOptions ?? {}),
    });
    // one size for all three: the picture as the studio scaled it
    const RW = clayShot.ref.width;
    const RH = clayShot.ref.height;
    const fit = (r: Rgb): Rgb =>
      r.width === RW && r.height === RH
        ? r
        : {
            width: RW,
            height: RH,
            data: cutScaled(r, [0, 0, r.width, r.height], RW, RH),
          };
    const clay = fit(clayShot.model);
    const col = fit(colShot.model);
    const ks = RH / H;
    const ksx = RW / W;

    // the picture: reused from an earlier call when the file and the render size are the same
    const st = fs.statSync(pic.file);
    const key = `${path.resolve(pic.file)}|${st.size}|${st.mtimeMs}|${RW}x${RH}|${typeof pic.outline === "string" ? pic.outline : pic.outline ? "bytes" : "flood"}`;
    const cacheDir = path.join(dir, "picture-cache");
    const cacheFile = path.join(cacheDir, "cache.json");
    let cache: { key: string; panels: Record<string, string> } = {
      key,
      panels: {},
    };
    let picReused = false;
    let picR: Rgb = clayShot.ref;
    let fg: Uint8Array;
    if (fs.existsSync(cacheFile)) {
      const c = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as typeof cache;
      if (c.key === key && fs.existsSync(path.join(cacheDir, "fg.png"))) {
        cache = c;
        picReused = true;
      }
    }
    fs.mkdirSync(cacheDir, { recursive: true });
    if (picReused) {
      picR = rgbOf(await decode(path.join(cacheDir, "pic.png")));
      const fr = await decode(path.join(cacheDir, "fg.png"));
      fg = Uint8Array.from({ length: W * H }, (_, i) =>
        fr.data[i * fr.channels]! >= 128 ? 1 : 0,
      );
    } else {
      for (const f of Object.values(cache.panels))
        if (fs.existsSync(f)) fs.rmSync(f);
      cache = { key, panels: {} };
      await encodePng(
        { width: RW, height: RH, channels: 3, data: picR.data },
        path.join(cacheDir, "pic.png"),
      );
      if (pic.outline) {
        if (typeof pic.outline === "string") {
          const r = await decode(pic.outline);
          if (r.width !== W || r.height !== H)
            throw new CloseupsError(
              `picture ${pic.name}: outline ${pic.outline} is ${r.width} x ${r.height} px, the picture ${W} x ${H} px.`,
              "an outline made on this picture",
            );
          fg = Uint8Array.from({ length: W * H }, (_, i) =>
            r.data[i * r.channels]! >= 128 ? 1 : 0,
          );
        } else {
          if (pic.outline.length !== W * H)
            throw new CloseupsError(
              `picture ${pic.name}: an outline of ${pic.outline.length} bytes is not the picture's ${W} x ${H}.`,
              "one byte per picture px",
            );
          fg = Uint8Array.from(pic.outline, (v) => (v ? 1 : 0));
        }
      } else fg = pictureForeground(rgbOf(await decode(pic.file)));
      await encodePng(
        {
          width: W,
          height: H,
          channels: 1,
          data: Uint8Array.from(fg, (v) => (v ? 255 : 0)),
        },
        path.join(cacheDir, "fg.png"),
      );
    }

    // the model's mask at picture px (the clay render's px at the centre of each picture px)
    const cm = modelMask(clay);
    const mm = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const rx = Math.min(RW - 1, Math.floor((x + 0.5) * ksx));
        const ry = Math.min(RH - 1, Math.floor((y + 0.5) * ks));
        mm[y * W + x] = cm[ry * RW + rx]!;
      }
    const fgShare = shareIn(fg, W, H, [0, 0, W, H]);
    const outlineFound = fgShare > 0.002 && fgShare < 0.85;
    const field = outlineFound ? silhouetteField(mm, fg, W, H) : null;
    const whole = field ? silhouetteGap(field) : null;
    const mppAt = proj.mpp(dMed);
    const alignment = whole
      ? {
          median_px: f3(whole.median),
          largest_px: f3(whole.largest),
          median_m: f3(whole.median * mppAt),
          largest_m: f3(whole.largest * mppAt),
          at_px: whole.at,
          threshold_px: thr,
          places_not_measured: whole.median > thr,
        }
      : null;
    const alignNote = alignment
      ? `the model's silhouette sits off the picture's by median ${f1(alignment.median_px)} px (${alignment.median_m} m), largest ${f1(alignment.largest_px)} px (${alignment.largest_m} m) at picture (${alignment.at_px.join(", ")})${alignment.places_not_measured ? `: over ${thr} px, places in this view are not measured, shapes are` : ""}${pic.outline ? "" : " (the picture's outline found by flood fill from its border, a guess on a busy backdrop: give outline for a sure number)"}`
      : `alignment not measured: no outline found in the picture (${Math.round(fgShare * 100)} % of it is foreground); give the picture's outline to measure it`;

    // the grid: stated, by real size, or about `tiles` square tiles
    let area: Box = [0, 0, W, H];
    const grid0 = pic.grid ?? spec.grid;
    let tileM: number | null = null;
    const gridFor = (a: Box): [number, number] => {
      if (grid0) return grid0;
      if (spec.tileSize) {
        const t = spec.tileSize / mppAt;
        tileM = spec.tileSize;
        return [countFor(a[2], t, ov), countFor(a[3], t, ov)];
      }
      return squareGrid(a, spec.tiles ?? 12);
    };
    let [cols, rows] = gridFor(area);
    const isBack = (b: Box) =>
      shareIn(mm, W, H, b) < 0.003 && shareIn(fg, W, H, b) < 0.003;
    let g = gridBoxes(area, cols, rows, ov);
    let back = g.out.filter((t) => isBack(t.box)).length;
    let refit: string | null = null;
    if (back * 2 > g.out.length) {
      const mb = maskBox(mm, W, H);
      const pb = outlineFound ? maskBox(fg, W, H) : null;
      const u = [mb, pb].filter((b): b is Box => !!b);
      if (u.length) {
        const x0 = Math.min(...u.map((b) => b[0]));
        const y0 = Math.min(...u.map((b) => b[1]));
        const x1 = Math.max(...u.map((b) => b[0] + b[2]));
        const y1 = Math.max(...u.map((b) => b[1] + b[3]));
        const mg = 0.04 * Math.max(x1 - x0, y1 - y0);
        const a: Box = [Math.max(0, x0 - mg), Math.max(0, y0 - mg), 0, 0];
        a[2] = Math.min(W, x1 + mg) - a[0];
        a[3] = Math.min(H, y1 + mg) - a[1];
        const n = cols * rows;
        const before = `${cols} x ${rows}`;
        area = a;
        [cols, rows] =
          spec.tileSize && !grid0 ? gridFor(area) : squareGrid(area, n);
        g = gridBoxes(area, cols, rows, ov);
        back = g.out.filter((t) => isBack(t.box)).length;
        refit = `the ${before} grid was background in most tiles, so the grid was refitted to the asset's box [${area.map((v) => Math.round(v)).join(", ")}] px as ${cols} x ${rows}`;
      }
    }

    // sheet making
    const viewSheets: { rec: SheetRecord; warn: boolean }[] = [];
    const head = `${spec.asset} | ${pic.name}`;
    const panelOf = async (
      id: string,
      b: Box,
      shift: [number, number],
    ): Promise<{
      pic: Uint8Array;
      clay: Uint8Array;
      col: Uint8Array;
      pw: number;
      ph: number;
    }> => {
      const rb: Box = [b[0] * ksx, b[1] * ks, b[2] * ksx, b[3] * ks];
      let ph = Math.round(Math.max(360, Math.min(ph0, rb[3])));
      let pw = Math.max(40, Math.round((rb[2] * ph) / rb[3]));
      if (pw > 900) {
        pw = 900;
        ph = Math.max(60, Math.round((rb[3] * pw) / rb[2]));
      }
      const mb: Box = [
        rb[0] + shift[0] * ksx,
        rb[1] + shift[1] * ks,
        rb[2],
        rb[3],
      ];
      const ck = `${id}|${rb.map((v) => v.toFixed(2)).join(",")}|${pw}x${ph}`;
      let pr: Uint8Array;
      const cf = cache.panels[ck];
      if (picReused && cf && fs.existsSync(cf)) {
        pr = rgbOf(await decode(cf)).data;
        reused++;
      } else {
        pr = cutScaled(picR, rb, pw, ph);
        const f = path.join(cacheDir, `${safe(id)}.png`);
        await encodePng({ width: pw, height: ph, channels: 3, data: pr }, f);
        cache.panels[ck] = f;
      }
      return {
        pic: pr,
        clay: cutScaled(clay, mb, pw, ph),
        col: cutScaled(col, mb, pw, ph),
        pw,
        ph,
      };
    };
    const tileBoxM = (b: Box): SheetRecord["box_m"] => {
      if (proj.flat) {
        const f = proj.flat;
        return {
          right: [
            f3((b[0] - f.origin[0]) * f.mpp),
            f3((b[0] + b[2] - f.origin[0]) * f.mpp),
          ],
          up: [
            f3((f.origin[1] - b[1] - b[3]) * f.mpp),
            f3((f.origin[1] - b[1]) * f.mpp),
          ],
        };
      }
      return {
        width: f3(b[2] * mppAt),
        height: f3(b[3] * mppAt),
        depth: f3(dMed),
      };
    };
    const make = async (
      kind: SheetRecord["kind"],
      id: string,
      b: Box,
      box_m: SheetRecord["box_m"],
      note: string,
    ) => {
      let shift: [number, number] = [0, 0];
      let shiftText = "";
      if (spec.align === "tile" && outlineFound) {
        const s = bestShift(
          mm,
          fg,
          W,
          H,
          b,
          Math.round(0.2 * Math.min(b[2], b[3])),
        );
        if (s.dx || s.dy) {
          shift = [s.dx, s.dy];
          shiftText = `model panels shifted by (${s.dx}, ${s.dy}) picture px to lay their silhouette on the picture's (mismatch ${Math.round(s.before * 100)} % to ${Math.round(s.after * 100)} %): places here are shown aligned, not measured`;
        }
      }
      const gap = field ? silhouetteGap(field, b) : null;
      // the view as a whole lies on the picture, but not here: a difference of place or size
      const offHere =
        !!gap &&
        !!alignment &&
        !alignment.places_not_measured &&
        gap.median > thr;
      const p = await panelOf(id, b, shift);
      const file = path.join(
        dir,
        `${kind === "tile" ? "tile" : kind}-${safe(id.replace(/^(tile|part|extra) /, ""))}.png`,
      );
      const label = `${head} | ${id}${note ? ` (${note})` : ""} | picture px ${b.map((v) => Math.round(v)).join(", ")}`;
      const sub: string[] = [];
      if ("min" in box_m)
        sub.push(
          `model box [${box_m.min.join(", ")}] to [${box_m.max.join(", ")}] m`,
        );
      else if ("right" in box_m)
        sub.push(
          `spans ${box_m.right[0]} to ${box_m.right[1]} m across, ${box_m.up[0]} to ${box_m.up[1]} m up`,
        );
      else
        sub.push(
          `about ${box_m.width} x ${box_m.height} m at the model's median depth ${box_m.depth} m`,
        );
      const warn: string[] = [];
      if (gap)
        sub.push(
          `silhouette off the picture's here: median ${f1(gap.median)} px, largest ${f1(gap.largest)} px`,
        );
      if (alignment?.places_not_measured)
        warn.push(
          "places in this view are not measured: compare shapes, not positions",
        );
      if (offHere)
        warn.push(
          `the view lies on the picture (median ${f1(alignment!.median_px)} px) but here the silhouette is off by median ${f1(gap!.median)} px: a part out of place or of the wrong size`,
        );
      if (!field) warn.push("alignment not measured here (no picture outline)");
      if (shiftText) warn.push(shiftText);
      await writePanels(
        [
          { rgb: p.pic, caption: "picture" },
          {
            rgb: p.clay,
            caption: clayDetail
              ? "model, clay + edges + normal map"
              : "model, clay + edges",
          },
          {
            rgb: p.col,
            caption: `model, ${colourMode === "textured" ? "texture" : colourMode === "colors" ? "colours" : "clay"}`,
          },
        ],
        p.pw,
        p.ph,
        [label, ...sub],
        warn,
        file,
      );
      const rec: SheetRecord = {
        view: pic.name,
        kind,
        id,
        label,
        box_px: b.map((v) => +v.toFixed(1)) as Box,
        box_m,
        file,
        gap_px: gap ? f3(gap.median) : null,
        ...(shiftText ? { shift_px: shift } : {}),
        places_not_measured: alignment ? alignment.places_not_measured : null,
        ...(offHere ? { off_here: true } : {}),
        ...(note ? { note } : {}),
      };
      viewSheets.push({ rec, warn: warn.length > 0 });
    };

    for (const t of g.out) {
      if (isBack(t.box)) continue;
      await make("tile", `tile ${t.id}`, t.box, tileBoxM(t.box), "");
    }
    // parts: each copy's box through the view
    const leftOut: string[] = [];
    let nParts = 0;
    for (const c of wantParts ?? []) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const lo: V3 = [Infinity, Infinity, Infinity];
      const hi: V3 = [-Infinity, -Infinity, -Infinity];
      let ds = 0;
      let dn = 0;
      for (const t of c.tris)
        for (let j = 0; j < 3; j++) {
          const v = m.clay.indices[3 * t + j]!;
          const p: V3 = [P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!];
          for (let a = 0; a < 3; a++) {
            lo[a] = Math.min(lo[a]!, p[a]!);
            hi[a] = Math.max(hi[a]!, p[a]!);
          }
          const q = proj.px(p);
          if (!q) continue;
          ds += q[2];
          dn++;
          x0 = Math.min(x0, q[0]);
          y0 = Math.min(y0, q[1]);
          x1 = Math.max(x1, q[0]);
          y1 = Math.max(y1, q[1]);
        }
      if (!Number.isFinite(x0)) {
        leftOut.push(`${c.id} (behind the camera)`);
        continue;
      }
      if (Math.max(x1 - x0, y1 - y0) < (spec.minPart ?? 8)) {
        leftOut.push(`${c.id} (under ${spec.minPart ?? 8} px)`);
        continue;
      }
      if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) {
        leftOut.push(`${c.id} (outside the picture)`);
        continue;
      }
      let note = c.note;
      if (c.note) {
        // the other copy's mean depth: which of the two is nearer the camera
        const other = (wantParts ?? []).find(
          (o) => o.body === c.body && o.id !== c.id,
        );
        if (other && proj.perspective) {
          let os = 0;
          let on = 0;
          for (const t of other.tris)
            for (let j = 0; j < 3; j++) {
              const v = m.clay.indices[3 * t + j]!;
              const q = proj.px([P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!]);
              if (q) ((os += q[2]), on++);
            }
          if (on && dn)
            note +=
              ds / dn <= os / on
                ? ", nearer the camera"
                : ", farther from the camera";
        }
      }
      const mg = Math.max(x1 - x0, y1 - y0) * pad + 6;
      const b: Box = [x0 - mg, y0 - mg, x1 - x0 + 2 * mg, y1 - y0 + 2 * mg];
      await make(
        "part",
        `part ${c.id}`,
        b,
        { min: lo.map(f3) as V3, max: hi.map(f3) as V3 },
        note,
      );
      nParts++;
    }
    for (const e of pic.extra ?? []) {
      if (!e.name || !Array.isArray(e.box) || e.box.length !== 4)
        throw new CloseupsError(
          `picture ${pic.name}: an extra place needs name and box [x, y, w, h] in picture px; got ${JSON.stringify(e)}.`,
          '{ "name": "lamp", "box": [400, 120, 60, 40] }',
        );
      const mg = Math.max(e.box[2], e.box[3]) * pad + 6;
      const b: Box = [
        e.box[0] - mg,
        e.box[1] - mg,
        e.box[2] + 2 * mg,
        e.box[3] + 2 * mg,
      ];
      await make(
        "extra",
        `extra ${e.name}`,
        b,
        tileBoxM(e.box),
        "a place the document does not state",
      );
    }
    fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1));

    // the index of this view
    const thumbs: { rgb: Rgb; label: string; warn?: boolean }[] = [];
    for (const s of viewSheets) {
      const r = rgbOf(await decode(s.rec.file));
      const tw = 420;
      const th = Math.max(1, Math.round((r.height * tw) / r.width));
      thumbs.push({
        rgb: {
          width: tw,
          height: th,
          data: cutScaled(r, [0, 0, r.width, r.height], tw, th),
        },
        label: s.rec.id.replace(/^tile /, "tile ").slice(0, 48),
        warn: s.warn,
      });
    }
    const index = path.join(dir, "index.png");
    await writeIndex(
      `${head} | ${viewSheets.length} sheets | ${alignment ? (alignment.places_not_measured ? "places NOT measured" : "places measured") : "alignment not measured"}`,
      thumbs,
      index,
    );
    sheets.push(...viewSheets.map((s) => s.rec));
    return {
      view: pic.name,
      picture: [W, H],
      render: [RW, RH],
      scale: f3(ks),
      camera: proj.flat
        ? `flat ${proj.flat.view} at ${proj.flat.mpp} m/px, origin (${proj.flat.origin.join(", ")}) px`
        : "the picture's solved perspective camera",
      alignment,
      alignment_note: alignNote,
      grid: {
        cols,
        rows,
        overlap: ov,
        area: area.map((v) => Math.round(v)) as Box,
        refit,
        tile_m: tileM,
      },
      tiles: viewSheets.filter((s) => s.rec.kind === "tile").length,
      background_skipped: back,
      parts: nParts,
      extra: (pic.extra ?? []).length,
      left_out: leftOut,
      picture_reused: picReused,
      index,
    };
  }

  // sheets.json and findings.json
  const sheetsJson = path.join(spec.out, "sheets.json");
  fs.writeFileSync(
    sheetsJson,
    JSON.stringify({ asset: spec.asset, views, sheets }, null, 1),
  );
  const findings = path.join(spec.out, "findings.json");
  if (fs.existsSync(findings)) {
    // a filled file from an earlier call is kept beside, never overwritten
    try {
      const old = JSON.parse(fs.readFileSync(findings, "utf8")) as FindingsFile;
      if (
        old.sheets?.some((s) =>
          ["shape", "edges", "missing", "extra", "surface"].some(
            (h) => (s as Record<string, unknown>)[h],
          ),
        )
      )
        fs.copyFileSync(
          findings,
          path.join(spec.out, "findings-previous.json"),
        );
    } catch {
      fs.copyFileSync(findings, path.join(spec.out, "findings-previous.json"));
    }
  }
  const entries: Omit<
    FindingEntry,
    "shape" | "edges" | "missing" | "extra" | "surface"
  >[] = sheets.map((s) => ({
    view: s.view,
    sheet: s.id + (s.note ? ` (${s.note})` : ""),
    kind: s.kind,
    file: s.file,
    ...(s.places_not_measured ? { placesNotMeasured: true } : {}),
  }));
  fs.writeFileSync(
    findings,
    JSON.stringify(emptyFindings(spec.asset, entries), null, 1),
  );

  const seconds = +((Date.now() - t0) / 1000).toFixed(1);
  const worst = [...views]
    .filter((v) => v.alignment)
    .sort((a, b) => b.alignment!.median_px - a.alignment!.median_px)[0];
  const lines = [
    `closeups: ${sheets.length} sheets for ${views.length} picture${views.length === 1 ? "" : "s"} of ${spec.asset}; open ${views[0]!.index} first, then fill ${findings} (every sheet, five heads) and run closeupsCheck on it${worst?.alignment?.places_not_measured ? `; in picture "${worst.view}" ${worst.alignment_note}` : ""}`,
    ...views.map(
      (v) =>
        `${v.view}: ${v.tiles} tiles (${v.background_skipped} background in both, skipped), ${v.parts} part crops, ${v.extra} extra; ${v.camera}; ${v.alignment_note}${v.grid.refit ? `; ${v.grid.refit}` : ""}${v.left_out.length ? `; parts left out: ${v.left_out.slice(0, 8).join(", ")}${v.left_out.length > 8 ? ", ..." : ""}` : ""}`,
    ),
    `cost: ${renders} renders (model only: clay and ${colourMode === "textured" ? "texture" : "colour"} per picture), ${seconds} s, ${sheets.length} sheets; picture panels ${reused ? `reused ${reused} from the earlier call` : "made new"}; written ${sheetsJson}`,
  ];
  return {
    lines,
    views,
    sheets,
    findings,
    sheetsJson,
    renders,
    seconds,
    reused,
  };
}
