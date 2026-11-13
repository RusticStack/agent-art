// Look service: a mesh in, one studio sheet (PNG) out.
// Axes: right-handed, Y up, metres. The asset faces +Z; its left side is +X.
// A view names where the camera stands: azimuth from +Z towards +X, elevation up from the ground plane.
// Light directions are in picture terms: "left" is the viewer's left.
import fs from "node:fs";
import path from "node:path";
import { Renderer } from "../backends/renderer.ts";
import type {
  TileRect,
  WireMarks,
  WireMesh,
  WireSheetRequest,
  WireView,
} from "../backends/renderer.ts";
import {
  checkMesh,
  meshFacts,
  meshKind,
  readMeshFile,
  regionTriangles,
  trianglesBox,
} from "./mesh.ts";
import type { Mesh, MeshFacts } from "./mesh.ts";
import { placeFaults } from "./faults.ts";
import type { FaultLine, PlacedFault } from "./faults.ts";

type V3 = [number, number, number];

/** A perspective camera, metres. Either position (+ target), or az/el/distance round the target, or a matrix. */
export type Camera = {
  /** Vertical field of view, degrees (1 to 170). Default 40. */
  fov?: number;
  position?: V3;
  /** Default: the centre of the model's bounding box. */
  target?: V3;
  az?: number;
  el?: number;
  distance?: number;
  /** Camera to world, 16 numbers, column-major (as three.js `matrixWorld`). */
  matrix?: number[];
  /** Projection, 16 numbers, column-major. Replaces fov. */
  projection?: number[];
};

export type View = { name: string; az?: number; el?: number; camera?: Camera };
export type ViewInput =
  | string
  | { az: number; el: number; name?: string }
  | { camera: Camera; name?: string };

/** Named views. Three-quarter views sit 45 degrees round and 30 degrees up (or down for `_low`). */
export const VIEWS: Record<string, View> = {
  front: { name: "front", az: 0, el: 0 },
  back: { name: "back", az: 180, el: 0 },
  left: { name: "left", az: 90, el: 0 },
  right: { name: "right", az: -90, el: 0 },
  top: { name: "top", az: 0, el: 90 },
  bottom: { name: "bottom", az: 0, el: -90 },
  front_left: { name: "front_left", az: 45, el: 30 },
  front_right: { name: "front_right", az: -45, el: 30 },
  back_left: { name: "back_left", az: 135, el: 30 },
  back_right: { name: "back_right", az: -135, el: 30 },
  front_left_low: { name: "front_left_low", az: 45, el: -30 },
  front_right_low: { name: "front_right_low", az: -45, el: -30 },
  back_left_low: { name: "back_left_low", az: 135, el: -30 },
  back_right_low: { name: "back_right_low", az: -135, el: -30 },
};

/** Default 8: four three-quarter views from above, front, side, top, one from below. */
export const DEFAULT_VIEWS = [
  "front_left",
  "front_right",
  "back_left",
  "back_right",
  "front",
  "left",
  "top",
  "front_left_low",
];

function finite(v: unknown, n: number): v is number[] {
  return (
    Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x))
  );
}

function checkCamera(c: Camera): Camera {
  const fov = c.fov ?? 40;
  if (!(fov >= 1 && fov <= 170))
    throw new Error(`look: camera fov ${fov} is outside 1..170 degrees`);
  if (c.matrix !== undefined && !finite(c.matrix, 16))
    throw new Error("look: camera matrix needs 16 numbers (column-major)");
  if (c.projection !== undefined && !finite(c.projection, 16))
    throw new Error("look: camera projection needs 16 numbers (column-major)");
  if (c.position !== undefined && !finite(c.position, 3))
    throw new Error("look: camera position needs [x, y, z] in metres");
  if (c.target !== undefined && !finite(c.target, 3))
    throw new Error("look: camera target needs [x, y, z] in metres");
  if (!c.matrix && !c.position && !(Number(c.distance) > 0))
    throw new Error(
      "look: a camera needs a position, a matrix, or az, el and distance, e.g. {camera:{fov:35, az:30, el:15, distance:2}}",
    );
  return { ...c, fov };
}

/** A view by name, or `az,el` / `az:el` in degrees, or an object (angles or a perspective camera). */
export function resolveView(v: ViewInput): View {
  if (typeof v === "object") {
    if ("camera" in v && v.camera)
      return { name: v.name ?? "camera", camera: checkCamera(v.camera) };
    const o = v as { az: number; el: number; name?: string };
    return { name: o.name ?? `az${o.az}_el${o.el}`, az: o.az, el: o.el };
  }
  const named = VIEWS[v];
  if (named) return named;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,:]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
  if (m) {
    const az = Number(m[1]);
    const el = Number(m[2]);
    if (el < -90 || el > 90)
      throw new Error(`look: elevation ${el} is outside -90..90`);
    return { name: `az${az}_el${el}`, az, el };
  }
  throw new Error(
    `look: unknown view "${v}". Use one of ${Object.keys(VIEWS).join(", ")}, or "azimuth,elevation" in degrees`,
  );
}

/** Key light direction by name (`upper_front_left`, `left`, `lower_back_right`...) or a vector, picture terms. */
export function resolveKey(k: string | V3): V3 {
  if (Array.isArray(k)) {
    if (!finite(k, 3) || Math.hypot(...k) === 0)
      throw new Error("look: key light vector needs three numbers, not all 0");
    return [...k] as V3;
  }
  const v: V3 = [0, 0, 0];
  const words = k
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean);
  const table: Record<string, [number, number]> = {
    upper: [1, 0.75],
    high: [1, 0.75],
    top: [1, 0.75],
    lower: [1, -0.75],
    low: [1, -0.75],
    below: [1, -0.75],
    front: [2, 0.65],
    back: [2, -0.65],
    behind: [2, -0.65],
    left: [0, -0.55],
    right: [0, 0.55],
  };
  for (const w of words) {
    const e = table[w];
    if (!e)
      throw new Error(
        `look: unknown key light word "${w}". Use upper, lower, front, back, left, right (e.g. "upper_front_left") or [x, y, z]`,
      );
    v[e[0]] = e[1];
  }
  if (!words.length) throw new Error("look: key light name is empty");
  return v;
}

export type Reference = {
  /** Picture file (PNG, JPEG or WebP). */
  file: string;
  /** Crop rectangle in picture pixels: [x, y, width, height]. Whole picture when absent. */
  crop?: [number, number, number, number];
  /** The view the model is shown from beside the crop (angles or a perspective camera). */
  view: ViewInput;
  /** Mirror the crop left to right (for pictures stored mirrored). */
  flip?: boolean;
  /** Metres per picture pixel. With it (or `length`) the model is drawn at the picture's scale and over it. */
  mpp?: number;
  /** One known length in the picture: two picture pixels and the metres between them. */
  length?: { a: [number, number]; b: [number, number]; metres: number };
  /** Picture pixel where the model's bounding-box centre lies (default: crop centre). */
  at?: [number, number];
};

export type Marks = {
  /** Number every region (true) or the named ones (names or operation ids). */
  regions?: boolean | string[];
  /** Points in metres. */
  landmarks?: { name: string; at: V3 }[];
  /** Polylines in metres. */
  edges?: { name: string; points: V3[] }[];
};

export type SheetOptions = {
  views?: ViewInput[];
  /** Tile side in pixels (at least 700). */
  tile?: number;
  columns?: number;
  /** "clay" (default), "colors" (per-face colours) or "textured" (a .glb with its materials). */
  mode?: "clay" | "colors" | "textured";
  /** Same as mode "colors". */
  colors?: boolean;
  /** Clay colour (CSS colour), for exposure checks. */
  clay?: string;
  /** Lines: feature edges (default, facets meeting at over 20 degrees), the mesh's hard edges, both, or none (false). */
  edges?: boolean | "feature" | "hard" | "both";
  /** "fit" (default: each tile fits its view), "shared" (one scale for all tiles), or metres per pixel. */
  scale?: "fit" | "shared" | number;
  /** Key light: direction by name or vector (picture terms), and key against fill strength (default 3.45). */
  light?: { key?: string | V3; ratio?: number };
  /** Close-up: frame these regions or this box (metres) in every view. `pad` in metres (default 15% of the box). */
  close?: { region?: string | string[]; box?: [V3, V3]; pad?: number };
  marks?: Marks;
  /** Faults from the kernel's validity report (its `faults` list, or the whole report). */
  faults?: FaultLine[] | { faults: FaultLine[] };
  reference?: Reference;
};

export type SheetMark = {
  n: number;
  kind: "region" | "landmark" | "edge" | "fault";
  name: string;
};

export type Sheet = {
  png: Uint8Array;
  width: number;
  height: number;
  tiles: TileRect[];
  backdrop: string;
  views: View[];
  facts: MeshFacts;
  /** "fit", "shared" or "fixed"; with shared or fixed, `mpp` is the scale of every orthographic tile. */
  scale: { mode: "fit" | "shared" | "fixed"; mpp: number | null };
  marks: SheetMark[];
  faults: PlacedFault[];
  close: { min: V3; max: V3 } | null;
  overlay: { gapPx: number; at: number[]; on: "model" | "reference" } | null;
  /** The reference's metres per picture pixel, when given. */
  referenceMpp: number | null;
  ms: number;
};

const MIN_TILE = 700;

function b64(a: ArrayLike<number>, kind: "f32" | "u32"): string {
  const typed = kind === "f32" ? Float32Array.from(a) : Uint32Array.from(a);
  return Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString(
    "base64",
  );
}

function toWire(m: Mesh): WireMesh {
  return {
    positions: b64(m.positions, "f32"),
    indices: b64(m.indices, "u32"),
    faceColors: m.faceColors ? b64(m.faceColors, "f32") : null,
  };
}

function fromWire(w: WireMesh): Mesh {
  const f = (s: string) => {
    const b = Buffer.from(s, "base64");
    return new Float32Array(
      b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    );
  };
  const u = (s: string) => {
    const b = Buffer.from(s, "base64");
    return new Uint32Array(
      b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    );
  };
  return {
    positions: f(w.positions),
    indices: u(w.indices),
    faceColors: w.faceColors ? f(w.faceColors) : null,
  };
}

const PICTURE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function closeBox(
  mesh: Mesh,
  close: NonNullable<SheetOptions["close"]>,
): { min: V3; max: V3 } {
  let lo: V3, hi: V3;
  if (close.box) {
    if (!finite(close.box[0], 3) || !finite(close.box[1], 3))
      throw new Error("look: close box needs [[x,y,z],[x,y,z]] in metres");
    lo = close.box[0].map((v, i) => Math.min(v, close.box![1][i])) as V3;
    hi = close.box[0].map((v, i) => Math.max(v, close.box![1][i])) as V3;
  } else if (close.region) {
    const names = Array.isArray(close.region) ? close.region : [close.region];
    [lo, hi] = trianglesBox(mesh, regionTriangles(mesh, names));
  } else throw new Error("look: close needs a region name or a box");
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const pad = close.pad ?? Math.max(0.15 * diag, 0.001);
  return {
    min: lo.map((v) => v - pad) as V3,
    max: hi.map((v) => v + pad) as V3,
  };
}

/** A studio: one browser kept open for many sheets. Close it when done. */
export class Studio {
  #r = new Renderer();
  #started = false;

  async #start(): Promise<Renderer> {
    if (!this.#started) {
      await this.#r.start();
      this.#started = true;
    }
    return this.#r;
  }

  /** Reads a mesh file; `.glb` is decoded in the browser and keeps its bytes for the textured mode. */
  async readMesh(file: string): Promise<Mesh> {
    if (!fs.existsSync(file)) throw new Error(`look: no file at ${file}`);
    if (meshKind(file) === "glb") {
      const r = await this.#start();
      const bytes = fs.readFileSync(file);
      const w = await r.loadGlb(bytes.toString("base64"));
      return {
        ...fromWire(w),
        glb: new Uint8Array(bytes),
        textured: !!w.textured,
      };
    }
    return readMeshFile(file);
  }

  async sheet(mesh: Mesh, opts: SheetOptions = {}): Promise<Sheet> {
    const t0 = performance.now();
    checkMesh(mesh);
    const tile = Math.round(opts.tile ?? 760);
    if (tile < MIN_TILE)
      throw new Error(
        `look: tile ${tile} px is below the ${MIN_TILE} px minimum`,
      );
    const views = (
      opts.views && opts.views.length ? opts.views : DEFAULT_VIEWS
    ).map(resolveView);
    const columns = Math.max(1, Math.min(opts.columns ?? 4, views.length));
    const mode = opts.mode ?? (opts.colors ? "colors" : "clay");
    if (mode === "colors" && !mesh.faceColors)
      throw new Error(
        "look: colors was asked for, but the mesh has no faceColors; leave colors off for clay",
      );
    if (mode === "textured" && !mesh.glb)
      throw new Error(
        "look: the textured mode needs a mesh read from a .glb file (Studio.readMesh); use clay or colors",
      );
    const edges =
      opts.edges === false
        ? "none"
        : opts.edges === true || opts.edges === undefined
          ? "feature"
          : opts.edges;
    if ((edges === "hard" || edges === "both") && !mesh.hardEdges)
      throw new Error(
        'look: hard edges were asked for, but the mesh has none; use edges "feature"',
      );

    // scale
    let scale: WireSheetRequest["scale"] = { mode: "fit" };
    if (typeof opts.scale === "number") {
      if (!(opts.scale > 0))
        throw new Error(
          `look: scale ${opts.scale} must be metres per pixel above 0, or "shared", or "fit"`,
        );
      scale = { mode: "fixed", mpp: opts.scale };
    } else if (opts.scale === "shared") scale = { mode: "shared" };
    else if (opts.scale !== undefined && opts.scale !== "fit")
      throw new Error(
        `look: unknown scale "${opts.scale}"; use "fit", "shared" or metres per pixel`,
      );

    // light
    let light: WireSheetRequest["light"];
    if (opts.light) {
      const ratio = opts.light.ratio;
      if (ratio !== undefined && !(ratio >= 0.5 && ratio <= 50))
        throw new Error(`look: light ratio ${ratio} is outside 0.5..50`);
      light = {
        key: opts.light.key ? resolveKey(opts.light.key) : undefined,
        ratio,
      };
    }

    const focus = opts.close ? closeBox(mesh, opts.close) : null;

    // marks: one number per item across the sheet
    const marks: SheetMark[] = [];
    const wireMarks: WireMarks = {};
    let n = 1;
    if (opts.marks?.regions) {
      if (!mesh.regionNames || !mesh.region)
        throw new Error(
          "look: region marks need a mesh with regions (use fromRegionMesh)",
        );
      const all = mesh.regionNames;
      let pick: number[];
      if (opts.marks.regions === true) pick = all.map((_, i) => i);
      else {
        const set = new Set<number>();
        for (const t of regionTriangles(mesh, opts.marks.regions))
          set.add(mesh.region[t]);
        pick = [...set].sort((a, b) => a - b);
      }
      wireMarks.regions = pick.map((r) => {
        marks.push({ n, kind: "region", name: all[r] });
        return { n: n++, region: r };
      });
    }
    if (opts.marks?.landmarks)
      wireMarks.landmarks = opts.marks.landmarks.map((l) => {
        if (!finite(l.at, 3))
          throw new Error(
            `look: landmark "${l.name}" needs at: [x, y, z] in metres`,
          );
        marks.push({ n, kind: "landmark", name: l.name });
        return { n: n++, at: l.at };
      });
    if (opts.marks?.edges)
      wireMarks.edges = opts.marks.edges.map((e) => {
        if (e.points.length < 2 || !e.points.every((p) => finite(p, 3)))
          throw new Error(
            `look: edge "${e.name}" needs at least two points [x, y, z] in metres`,
          );
        marks.push({ n, kind: "edge", name: e.name });
        return { n: n++, points: e.points };
      });
    const faultList = opts.faults
      ? Array.isArray(opts.faults)
        ? opts.faults
        : opts.faults.faults
      : [];
    const faults = placeFaults(mesh, faultList);
    const wireFaults = faults.map((f) => {
      marks.push({
        n,
        kind: "fault",
        name: `${f.kind} in ${f.region} at [${f.at.join(", ")}] m: ${f.detail} (${f.triangles.length} triangle${f.triangles.length === 1 ? "" : "s"})`,
      });
      return { n: n++, tris: f.triangles };
    });

    const req: WireSheetRequest = {
      ...toWire(mesh),
      useColors: mode === "colors",
      clay: opts.clay,
      edges,
      hardEdges: mesh.hardEdges ? b64(mesh.hardEdges, "u32") : null,
      regions:
        mesh.region && wireMarks.regions ? b64(mesh.region, "u32") : null,
      marks: wireMarks,
      faults: wireFaults,
      light,
      scale,
      focus,
      glb:
        mode === "textured" && mesh.glb
          ? Buffer.from(mesh.glb).toString("base64")
          : undefined,
      textured: mode === "textured",
      views: views as WireView[],
      tile,
      band: 40,
      gap: 8,
      columns,
    };
    let referenceMpp: number | null = null;
    if (opts.reference) {
      const ref = opts.reference;
      const mime = PICTURE_MIME[path.extname(ref.file).toLowerCase()];
      if (!mime)
        throw new Error(
          `look: reference picture must be .png, .jpg or .webp, got ${path.basename(ref.file)}`,
        );
      if (!fs.existsSync(ref.file))
        throw new Error(`look: no reference picture at ${ref.file}`);
      if (ref.mpp !== undefined) {
        if (!(ref.mpp > 0))
          throw new Error(
            "look: reference mpp must be metres per pixel above 0",
          );
        referenceMpp = ref.mpp;
      } else if (ref.length) {
        const { a, b, metres } = ref.length;
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!(d > 0) || !(metres > 0))
          throw new Error(
            "look: reference length needs two different pixels a, b and metres above 0",
          );
        referenceMpp = metres / d;
      }
      const at = ref.at
        ? ([
            ref.at[0] - (ref.crop?.[0] ?? 0),
            ref.at[1] - (ref.crop?.[1] ?? 0),
          ] as number[])
        : undefined;
      req.reference = {
        data: fs.readFileSync(ref.file).toString("base64"),
        mime,
        crop: ref.crop,
        flip: ref.flip,
        height: tile,
        view: resolveView(ref.view) as WireView,
        mpp: referenceMpp ?? undefined,
        at,
      };
    }
    const r = await this.#start();
    const out = await r.sheet(req);
    const ortho = out.tiles.filter(
      (t) => t.mpp && t.name !== "reference" && t.name !== "overlay",
    );
    return {
      png: new Uint8Array(Buffer.from(out.png, "base64")),
      width: out.width,
      height: out.height,
      tiles: out.tiles,
      backdrop: out.backdrop,
      views,
      facts: meshFacts(mesh),
      scale: {
        mode: scale.mode,
        mpp:
          scale.mode === "fit"
            ? null
            : scale.mode === "fixed"
              ? (scale.mpp as number)
              : (ortho.find((t) => views.some((v) => v.name === t.name))?.mpp ??
                null),
      },
      marks,
      faults,
      close: focus,
      overlay: out.overlay ?? null,
      referenceMpp,
      ms: Math.round(performance.now() - t0),
    };
  }

  /** Decodes a picture to RGBA (for measuring sheets). */
  async decode(
    png: Uint8Array,
  ): Promise<{ width: number; height: number; rgba: Uint8Array }> {
    const r = await this.#start();
    const d = await r.decode(Buffer.from(png).toString("base64"));
    return {
      width: d.width,
      height: d.height,
      rgba: new Uint8Array(Buffer.from(d.rgba, "base64")),
    };
  }

  /** Encodes RGBA to PNG (for tests that make their own pictures). */
  async encode(
    width: number,
    height: number,
    rgba: Uint8Array,
  ): Promise<Uint8Array> {
    const r = await this.#start();
    return new Uint8Array(
      Buffer.from(
        await r.encode(width, height, Buffer.from(rgba).toString("base64")),
        "base64",
      ),
    );
  }

  async close(): Promise<void> {
    await this.#r.close();
    this.#started = false;
  }
}

/** One sheet in one call (starts and closes the browser). For many sheets keep a Studio. */
export async function lookSheet(
  mesh: Mesh,
  opts: SheetOptions = {},
): Promise<Sheet> {
  const s = new Studio();
  try {
    return await s.sheet(mesh, opts);
  } finally {
    await s.close();
  }
}

function mmText(mpp: number): string {
  return `${+(mpp * 1000).toPrecision(3)} mm/px`;
}

/**
 * The reply: picture path first, then size, scale, views, overlay gap, marks and faults.
 * One line, or a few short lines when there are marks.
 */
export function sheetLine(sheet: Sheet, out: string): string {
  const [x, y, z] = sheet.facts.size.map((v) => +v.toFixed(3));
  const ref = sheet.tiles.some((t) => t.name === "reference")
    ? " + reference"
    : "";
  let scale: string;
  if (sheet.scale.mpp) scale = `scale ${mmText(sheet.scale.mpp)} on every tile`;
  else {
    const per = sheet.tiles
      .filter((t) => t.name !== "reference" && t.name !== "overlay")
      .map((t) => `${t.name} ${t.mpp ? mmText(t.mpp) : "perspective"}`);
    const uniq = [...new Set(per.map((p) => p.slice(p.indexOf(" ") + 1)))];
    scale =
      uniq.length === 1
        ? `scale ${uniq[0]}`
        : `scale per tile: ${per.join(", ")} (sizes differ between tiles; scale "shared" makes them comparable)`;
  }
  const close = sheet.close
    ? `, close-up of [${sheet.close.min.map((v) => +v.toFixed(4)).join(", ")}]..[${sheet.close.max.map((v) => +v.toFixed(4)).join(", ")}] m`
    : "";
  let line = `${out} | sheet ${sheet.width}x${sheet.height} px: model ${x} x ${y} x ${z} m, ${sheet.facts.triangles} triangles, views ${sheet.views.map((v) => v.name).join(" ")}${ref} | ${scale}${close}`;
  if (sheet.overlay) {
    const o = sheet.overlay;
    line += ` | overlay largest gap ${o.gapPx.toFixed(1)} px at picture (${Math.round(o.at[0])}, ${Math.round(o.at[1])}), ${o.on === "model" ? "model outline away from the reference" : "reference outline away from the model"}`;
  }
  const lines = [line];
  const kinds = ["region", "landmark", "edge"] as const;
  const named = sheet.marks.filter((m) =>
    (kinds as readonly string[]).includes(m.kind),
  );
  if (named.length)
    lines.push(
      `marks: ${named
        .slice(0, 40)
        .map((m) => `${m.n} ${m.name}`)
        .join(
          ", ",
        )}${named.length > 40 ? ` (+${named.length - 40} more)` : ""}`,
    );
  const faults = sheet.marks.filter((m) => m.kind === "fault");
  if (faults.length)
    lines.push(
      `faults (red): ${faults.map((m) => `${m.n} ${m.name}`).join("; ")}`,
    );
  return lines.join("\n");
}
