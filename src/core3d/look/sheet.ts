// Look service, first form: a mesh in, one studio sheet (PNG) out.
// Axes: right-handed, Y up, metres. The asset faces +Z; its left side is +X.
// A view names where the camera stands: azimuth from +Z towards +X, elevation up from the ground plane.
import fs from "node:fs";
import path from "node:path";
import { Renderer } from "../backends/renderer.ts";
import type { TileRect, WireMesh, WireView } from "../backends/renderer.ts";
import { checkMesh, meshFacts, meshKind, readMeshFile } from "./mesh.ts";
import type { Mesh, MeshFacts } from "./mesh.ts";

export type View = { name: string; az: number; el: number };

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

/** A view by name, or `az,el` / `az:el` in degrees, or an object. */
export function resolveView(
  v: string | { az: number; el: number; name?: string },
): View {
  if (typeof v === "object")
    return { name: v.name ?? `az${v.az}_el${v.el}`, az: v.az, el: v.el };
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

export type Reference = {
  /** Picture file (PNG, JPEG or WebP). */
  file: string;
  /** Crop rectangle in picture pixels: [x, y, width, height]. Whole picture when absent. */
  crop?: [number, number, number, number];
  /** The view the model is shown from beside the crop. */
  view: string | { az: number; el: number; name?: string };
  /** Mirror the crop left to right (for pictures stored mirrored). */
  flip?: boolean;
};

export type SheetOptions = {
  views?: (string | { az: number; el: number; name?: string })[];
  /** Tile side in pixels (at least 700). */
  tile?: number;
  columns?: number;
  /** Show the mesh's per-face colours instead of clay. */
  colors?: boolean;
  /** Clay colour (CSS colour), for exposure checks. */
  clay?: string;
  /** Thin dark lines on feature edges (facets meeting at over 20 degrees). Default on. */
  edges?: boolean;
  reference?: Reference;
};

export type Sheet = {
  png: Uint8Array;
  width: number;
  height: number;
  tiles: TileRect[];
  backdrop: string;
  views: View[];
  facts: MeshFacts;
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

  /** Reads a mesh file; `.glb` is decoded in the browser. */
  async readMesh(file: string): Promise<Mesh> {
    if (!fs.existsSync(file)) throw new Error(`look: no file at ${file}`);
    if (meshKind(file) === "glb") {
      const r = await this.#start();
      return fromWire(
        await r.loadGlb(fs.readFileSync(file).toString("base64")),
      );
    }
    return readMeshFile(file);
  }

  async sheet(mesh: Mesh, opts: SheetOptions = {}): Promise<Sheet> {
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
    const req = {
      ...toWire(mesh),
      useColors: !!opts.colors,
      clay: opts.clay,
      edges: opts.edges !== false,
      views: views as WireView[],
      tile,
      band: 40,
      gap: 8,
      columns,
      reference: undefined as
        | undefined
        | {
            data: string;
            mime: string;
            crop?: number[];
            flip?: boolean;
            height?: number;
            view: WireView;
          },
    };
    if (opts.colors && !mesh.faceColors)
      throw new Error(
        "look: colors was asked for, but the mesh has no faceColors; leave colors off for clay",
      );
    if (opts.reference) {
      const ref = opts.reference;
      const mime = PICTURE_MIME[path.extname(ref.file).toLowerCase()];
      if (!mime)
        throw new Error(
          `look: reference picture must be .png, .jpg or .webp, got ${path.basename(ref.file)}`,
        );
      if (!fs.existsSync(ref.file))
        throw new Error(`look: no reference picture at ${ref.file}`);
      req.reference = {
        data: fs.readFileSync(ref.file).toString("base64"),
        mime,
        crop: ref.crop,
        flip: ref.flip,
        height: tile,
        view: resolveView(ref.view),
      };
    }
    const r = await this.#start();
    const out = await r.sheet(req);
    return {
      png: new Uint8Array(Buffer.from(out.png, "base64")),
      width: out.width,
      height: out.height,
      tiles: out.tiles,
      backdrop: out.backdrop,
      views,
      facts: meshFacts(mesh),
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

/** The one-line reply: model size in metres, triangles, views, output path. */
export function sheetLine(sheet: Sheet, out: string): string {
  const [x, y, z] = sheet.facts.size.map((v) => +v.toFixed(3));
  const ref = sheet.tiles.some((t) => t.name === "reference")
    ? " + reference"
    : "";
  return `sheet ${sheet.width}x${sheet.height} px: model ${x} x ${y} x ${z} m, ${sheet.facts.triangles} triangles, views ${sheet.views.map((v) => v.name).join(" ")}${ref} -> ${out}`;
}
