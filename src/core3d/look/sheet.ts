// Look service: a mesh in, one studio sheet (PNG) out.
// Axes: right-handed, Y up, metres. The asset faces +Z; its left side is +X.
// A view names where the camera stands: azimuth from +Z towards +X, elevation up from the ground plane.
// Light directions are in picture terms: "left" is the viewer's left.
import fs from "node:fs";
import path from "node:path";
import { Renderer, bytesOf, rendererBackend } from "../backends/renderer.ts";
import { cpuSheet, cpuUnsupported, referencePixels } from "./compose.ts";
import type {
  Bytes,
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
  regionMatches,
  regionTriangles,
  trianglesBox,
} from "./mesh.ts";
import type { Mesh, MeshFacts } from "./mesh.ts";
import { documentNormals, shadingText } from "./normals.ts";
import type { ShadingOptions } from "./normals.ts";
import { materialsOnMesh, materialsText } from "./materials.ts";
import type { MaterialSpec } from "../surface/materials.ts";
import {
  environmentText,
  toneOf,
  toneText,
  wireEnvironment,
  type EnvironmentSpec,
  type ToneSpec,
} from "./environment.ts";
import {
  fitResult,
  pictureStats,
  type FitEntry,
  type FitResult,
  type FitStats,
} from "./fit.ts";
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
  /**
   * Degrees the camera turns about its view axis after aiming (with position or az/el). Positive
   * turns the camera anticlockwise as it looks, so the model turns clockwise in the picture.
   */
  roll?: number;
  /** Camera to world, 16 numbers, column-major (as three.js `matrixWorld`). */
  matrix?: number[];
  /** Projection, 16 numbers, column-major. Replaces fov. */
  projection?: number[];
  /** Width over height of the picture this camera was solved on: its tile keeps that shape. */
  aspect?: number;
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
  if (c.roll !== undefined && !Number.isFinite(c.roll))
    throw new Error("look: camera roll needs degrees");
  if (c.roll && c.matrix)
    throw new Error(
      "look: camera roll goes with a position or az/el; a matrix already holds the roll",
    );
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
  /**
   * A picture of the document whose fitted camera places the model (`camera: "look"`): its file
   * and its camera come from `SheetOptions.references`, so the model lands where the picture
   * shows it. `file` and `view` are then not needed.
   */
  camera?: string;
  /** Picture file (PNG, JPEG or WebP). */
  file?: string;
  /** Crop rectangle in picture pixels: [x, y, width, height]. Whole picture when absent. */
  crop?: [number, number, number, number];
  /** The view the model is shown from beside the crop (angles or a perspective camera). */
  view?: ViewInput;
  /** Mirror the crop left to right (for pictures stored mirrored). */
  flip?: boolean;
  /** Metres per picture pixel. With it (or `length`) the model is drawn at the picture's scale and over it. */
  mpp?: number;
  /** One known length in the picture: two picture pixels and the metres between them. */
  length?: { a: [number, number]; b: [number, number]; metres: number };
  /** Picture pixel where the model's bounding-box centre lies (default: crop centre). */
  at?: [number, number];
  /**
   * Picture pixel where the world origin (0, 0, 0) lies: what a tracing state knows. Needs a
   * scale (`mpp` or `length`) and an orthographic view. Replaces `at`.
   */
  origin?: [number, number];
  /** Outlines drawn over every tile of the reference row, in picture pixels. */
  outlines?: OutlineDraw[];
  /** Measure the largest gap between the model's outline and the picture (default true). */
  gap?: boolean;
  /** Third tile: the picture dimmed with the model over it (default: when the scale is known). */
  overlay?: boolean;
  /** Far-side (hidden) edges in the overlay: "faint" (default), "off" or "full". */
  hidden?: "faint" | "off" | "full";
  /**
   * The overlay shows our render over the picture at this opacity (0 to 1), our outline drawn,
   * instead of the dimmed picture with edges.
   */
  opacity?: number;
};

/** The document's pictures as a sheet takes them (`doc.references`): name, file, fitted camera. */
export type SheetReferences = {
  pictures: { name: string; file: string; camera?: unknown }[];
};

/**
 * The reference of a picture by name from the document's references, through its fitted camera
 * (stored by `setCamera` in the look service's form: fov, position, target, matrix, projection).
 */
export function referenceOf(
  refs: SheetReferences | undefined,
  ref: Reference,
): Reference & { file: string; view: ViewInput } {
  if (!ref.camera) {
    if (!ref.file || !ref.view)
      throw new Error(
        'look: a reference needs "file" and "view", or "camera": the name of a document picture with a fitted camera',
      );
    return ref as Reference & { file: string; view: ViewInput };
  }
  const pics = refs?.pictures ?? [];
  const pic = pics.find((p) => p.name === ref.camera);
  if (!pic)
    throw new Error(
      `look: reference camera "${ref.camera}": no such picture in references (${pics.map((p) => p.name).join(", ") || "none"}); pass the document's references as "references"`,
    );
  const cam = pic.camera as
    | {
        fov: number;
        matrix?: number[];
        projection?: number[];
        aspect?: number;
        position?: V3;
        target?: V3;
      }
    | undefined;
  if (!cam || !(cam.fov > 0))
    throw new Error(
      `look: picture "${pic.name}" has no fitted camera; fit one first (cameraFromLook, then setCamera)`,
    );
  return {
    ...ref,
    file: ref.file ?? pic.file,
    view: {
      name: pic.name,
      camera: {
        fov: cam.fov,
        ...(cam.matrix
          ? { matrix: cam.matrix }
          : { position: cam.position, target: cam.target }),
        ...(cam.projection ? { projection: cam.projection } : {}),
        ...(cam.aspect ? { aspect: cam.aspect } : {}),
      } as Camera,
    },
  };
}

/** One outline drawn over the reference row: picture pixels, a label, a colour, dashed when missing. */
export type OutlineDraw = {
  name: string;
  points: [number, number][];
  closed?: boolean;
  /** CSS colour (default orange). */
  colour?: string;
  dashed?: boolean;
  /** Label text (default the name); "" draws no label. */
  label?: string;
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
  /**
   * Key light: direction by name or vector, and key against fill strength (default 3.45).
   * `space` "camera" (default): the key is relative to each view's camera (picture terms), so
   * every view is lit from the front. "world": the key is fixed in world axes (x, y, z); the fill
   * stays with each view's camera so a view facing away from the key still shows its form.
   */
  light?: { key?: string | V3; ratio?: number; space?: "camera" | "world" };
  /**
   * Close-up: frame these regions or this box (metres) in every view. `pad` grows the box by
   * metres (default 0); `margin` is the share of the tile left round it (default 0.1, 10 %).
   * With a perspective camera stated by az, el and distance the camera is aimed at the box.
   */
  close?: {
    region?: string | string[];
    box?: [V3, V3];
    pad?: number;
    margin?: number;
  };
  /**
   * Flat colours: these bodies or regions (a name, a body's op prefix, or a prefix up to a dot)
   * in a stated colour ("#rrggbb", "#rgb" or [r, g, b] from 0 to 1); the rest stays clay (or keeps
   * its face colours). Names that match nothing are skipped and listed in `skipped`.
   */
  flat?: { region: string | string[]; colour: string | V3 }[];
  marks?: Marks;
  /** Lines drawn on the model as thin dark lines, hidden where the model covers them (seams laid on panels), metres. */
  seams?: V3[][];
  /** Faults from the kernel's validity report (its `faults` list, or the whole report). */
  faults?: FaultLine[] | { faults: FaultLine[] };
  reference?: Reference;
  /** The document's references, for a reference by `camera` name. */
  references?: SheetReferences;
  /**
   * The look's light: "flat_studio" (the flat clean planes of a studio product shot: key with cast
   * shadows, a soft light from above with a contact shadow on a plain mat, ambient from above,
   * low fill), or its parts stated. Off by default; clay sheets are unchanged without it.
   */
  look?: LookPreset | (LookLight & { preset?: LookPreset });
  /**
   * Normals: "flat" (default: one normal per facet, as every sheet before) or "document": smooth
   * across soft folds and unstated small folds, hard across stated hard edges, region borders,
   * large folds and faceted bodies (`documentNormals`). An object is "document" with its numbers.
   * A mesh with its own corner normals (an exact solid's) keeps them.
   */
  shading?: "flat" | "document" | ShadingOptions;
  /**
   * Materials that read (off by default; sheets without them are unchanged): the document's
   * named materials. A region wears the material in its name (`~name`), the mesh's
   * `regionMaterials`, or an `assign` entry; it is drawn with its roughness, metallic, clear
   * coat, transmission and tint, emissive, reflecting a generated studio (a soft box over the
   * key, a strip behind, a horizon band). With materials the shading defaults to "document".
   */
  materials?: Record<string, MaterialSpec>;
  /** Materials on bodies or regions by name (a preset name, a named material, or numbers). */
  assign?: { region: string | string[]; material: MaterialSpec }[];
  /** Strength of the studio's reflections on materials, 0..3 (default 1). */
  reflect?: number;
  /**
   * Draw the mesh's surface normal map (`texture.normal`, a baked detail or relief) in a clay,
   * colours or materials sheet too, and its occlusion (the metallic-roughness map's R) at
   * `occlusion` strength (0..1, default 0.6). Off by default (clay ignores the texture).
   */
  detail?: boolean | { occlusion?: number };
  /**
   * Every light and reflection times this (0.05..4, default 1: as before). A glossy light material
   * that burns out to white reads at 0.6 to 0.8. No tone curve: a face over white still clips.
   */
  exposure?: number;
  /** What surrounds the model in every tile: "studio" (default, the blue-grey or the look's mat) or "dark" (near black, so light parts and highlights read against it). */
  surround?: "studio" | "dark";
  /**
   * A stated surround for reflections (off by default; sheets without it are unchanged): a
   * preset ("dark-room", "bench", "shop") or soft boxes over a floor, a sky and a horizon band
   * (`look/environment.ts`). Every lit material reflects it by its roughness and takes a little
   * of its colour as ambient light; it replaces the textured mode's small studio and the
   * materials' generated studio. The reply's `environment` states the preset and its boxes.
   */
  environment?: EnvironmentSpec;
  /**
   * The tone curve: "none" (no curve: a face over white clips), "rolloff" (linear to a knee of 0.6,
   * then a shoulder that never reaches white) or { knee }. Default "rolloff" with an environment,
   * "none" without (as before).
   */
  tone?: ToneSpec;
  /**
   * Fit check in numbers: per entry, the mean colour and lightness spread of a picture region
   * (box or polygon of picture pixels; the file defaults to the sheet's reference) and of the
   * model region drawn in each model tile. The reply's `fit` gives both and "ours is N % lighter
   * and M % flatter".
   */
  fit?: FitEntry[];
};

/** The look presets: the flat studio, and one hard key with long hard shadows (a look picture's light). */
export type LookPreset = "flat_studio" | "hard_key";

/** The look's light, every part optional (the preset fills the rest). */
export type LookLight = {
  /** Key and top light cast shadows (shadow maps), default true. */
  shadows?: boolean;
  /** A plain mat under the model that catches the shadows: its colour, or false for none. */
  ground?: string | false;
  /** Key strength (default the studio's 1.9). */
  key?: number;
  /** Key direction in the model's own axes (toward the light), kept in every view as in a photo; a world key of the sheet's light wins. */
  dir?: V3;
  /** Light from straight above the model (its +y): top faces lighter, a soft contact shadow. 0..3. */
  top?: number;
  /** Ambient from above (sky white, the underside colour below). 0..3. */
  ambient?: number;
  /** The ambient's colour from below: undersides. */
  underside?: string;
  /** Fill from each view's camera and the rim light from behind. 0..3. */
  fill?: number;
  rim?: number;
  /** Darkness of the contact shadow on the mat under the model, 0..1 (0: none). */
  contact?: number;
  /** Reflections of the studio environment (textured mode). 0..3. */
  environment?: number;
  /**
   * Every light part above times this (0.05..16, default 1): the picture's exposure. A hard key
   * with little soft light needs more than 3 of key on dark paint; the exposure gives it without
   * changing the key against the rest. The renderer has no tone curve: a face over white clips.
   */
  exposure?: number;
} & LookExtras;

/** The look's parts that the preset leaves to the sheet. */
export type LookExtras = {
  /** The key's colour (default white), e.g. "#ffd2a0" for a low warm sun. */
  key_colour?: string;
  /** The ambient's colour from above (default white), e.g. "#b8c8e0" for a blue sky in the shade. */
  sky?: string;
  /** The mat lies under the model along this direction, model axes (default [0, 1, 0]); the light from above follows it. */
  up?: V3;
  /** Shadow softness on the mat and on the model, mm (default 2.5). */
  soft_mm?: number;
  /** Parts within this of the mat cast the contact shadow, mm (default 3). */
  contact_mm?: number;
  /** Darkness of the key's cast shadow on the mat, 0..1 (default 0.35). */
  shadow?: number;
  /** The cast shadow's length on the mat per unit of height (default from the key's elevation: 1 / tan). */
  shadow_length?: number;
  /** The studio colour behind the model in every tile (default the mat's colour). */
  backdrop?: string;
  /** Colours whose top, lit side, far side and under faces are measured in this light; the reply says which steps hold. */
  check?: string[];
  /** The least value step (0..255 luminance) between top, sides and under (default 12). */
  step?: number;
  /** Measure this light: a square of one material facing each normal (model axes), sRGB back in `Sheet.probe`. */
  probe?: {
    normals: V3[];
    colour?: string;
    roughness?: number;
    metalness?: number;
  };
};

/** The flat studio preset: flat clean planes (tops light, sides mid, undersides dark), cast and contact shadows on a grey mat. */
export const FLAT_STUDIO: Required<
  Omit<LookLight, "key" | keyof LookExtras>
> & { key: number } = {
  shadows: true,
  ground: "#8d9196",
  key: 1.7,
  dir: [-0.45, 0.8, 0.45],
  top: 0.9,
  ambient: 0.5,
  underside: "#262a30",
  fill: 0.22,
  rim: 0.15,
  environment: 0.45,
  contact: 0.6,
  exposure: 1,
};

/**
 * The hard key preset: one strong key (3) and almost no soft light (ambient 0.06, environment
 * 0.1, no light from above, fill or rim), so a face toward the key is about 20 times the light of
 * a face sideways to it (white 255 against about 70 at exposure 1); hard shadows (0.3 mm) cast
 * dark (0.8) on the mat and on the parts themselves. `hardKeyLook` (surface/hardkey.ts) sets its
 * soft share and exposure for stated steps; the colours route of `valuesFromLook` proposes it.
 */
export const HARD_KEY: Required<Omit<LookLight, "key" | keyof LookExtras>> & {
  key: number;
  soft_mm: number;
  shadow: number;
} = {
  shadows: true,
  ground: "#8d9196",
  key: 3,
  dir: [-0.45, 0.8, 0.45],
  top: 0,
  ambient: 0.06,
  underside: "#262a30",
  fill: 0,
  rim: 0,
  environment: 0.1,
  contact: 0.3,
  exposure: 1,
  soft_mm: 0.1,
  shadow: 0.8,
};

/** A preset's numbers by name. */
export function lookPreset(name: LookPreset): LookLight {
  if (name === "hard_key") return { ...HARD_KEY };
  return { ...FLAT_STUDIO };
}

function lookOf(l: SheetOptions["look"]): LookLight | null {
  if (l === undefined) return null;
  if (l === "flat_studio" || l === "hard_key") return lookPreset(l);
  if (typeof l !== "object" || l === null)
    throw new Error(
      `look: "${String(l)}" is not a look; use "flat_studio", "hard_key" or { shadows, ground, top, ambient, fill, ... }`,
    );
  const { preset, ...rest } = l;
  if (preset !== undefined && preset !== "flat_studio" && preset !== "hard_key")
    throw new Error(
      `look: preset "${preset}" is unknown; use "flat_studio" or "hard_key"`,
    );
  const out: LookLight = { ...lookPreset(preset ?? "flat_studio"), ...rest };
  if (
    out.exposure !== undefined &&
    !(
      typeof out.exposure === "number" &&
      out.exposure >= 0.05 &&
      out.exposure <= 16
    )
  )
    throw new Error(
      `look: exposure ${String(out.exposure)} must be a number from 0.05 to 16`,
    );
  for (const k of [
    "key",
    "top",
    "ambient",
    "fill",
    "rim",
    "environment",
    "contact",
  ] as const) {
    const v = out[k];
    if (v !== undefined && !(typeof v === "number" && v >= 0 && v <= 3))
      throw new Error(`look: ${k} ${String(v)} must be a number from 0 to 3`);
  }
  for (const k of [
    "ground",
    "underside",
    "backdrop",
    "key_colour",
    "sky",
  ] as const) {
    const v = out[k];
    if (typeof v === "string") cssColour(v, `look ${k}`);
  }
  if (out.up !== undefined) {
    const u = out.up;
    if (
      !Array.isArray(u) ||
      u.length !== 3 ||
      !u.every(Number.isFinite) ||
      !Math.hypot(...u)
    )
      throw new Error(
        "look: up needs [x, y, z] in the model's axes, not all 0 (the mat lies under the model along it)",
      );
  }
  for (const [k, lo, hi] of [
    ["soft_mm", 0.05, 100],
    ["contact_mm", 0, 1000],
    ["shadow", 0, 1],
    ["shadow_length", 0, 50],
    ["step", 0, 128],
  ] as const) {
    const v = out[k];
    if (v !== undefined && !(typeof v === "number" && v >= lo && v <= hi))
      throw new Error(`look: ${k} ${String(v)} must be ${lo} to ${hi}`);
  }
  for (const c of out.check ?? []) cssColour(c, "look check");
  return out;
}

function lookText(l: LookLight): string {
  return `look: key toward [${(l.dir ?? []).join(", ")}] in the model's axes ${l.shadows === false ? "without" : "with cast"} shadows (soft ${l.soft_mm ?? 2.5} mm), light from above ${l.top}${l.ground ? `, the ${l.ground} mat under the model along [${(l.up ?? [0, 1, 0]).join(", ")}] on every tile but views from below, contact shadow from parts within ${l.contact_mm ?? 3} mm of it${l.shadows === false ? "" : `, the key's shadow cast on it smooth (blurred to the softness, bilinear)${l.shadow_length !== undefined ? ` ${l.shadow_length} x the height long` : ""} and framed in views from above`}` : ", no mat"}, ambient from above ${l.ambient}, fill ${l.fill}, environment ${l.environment}${(l.exposure ?? 1) !== 1 ? `, exposure ${l.exposure} (every light part times it)` : ""}`;
}

/** The reply's value-step check: each colour's top, lit side, far side and under in the look's light. */
export function valueStepText(
  rows: {
    colour: string;
    top: number;
    lit: number;
    far: number;
    under: number;
  }[],
  step: number,
): string {
  const bad: string[] = [];
  const parts = rows.map((r) => {
    const pairs: [string, number, number][] = [
      ["top/lit side", r.top, r.lit],
      ["lit/far side", r.lit, r.far],
      ["far side/under", r.far, r.under],
    ];
    const low = pairs.filter(([, a, b]) => a - b < step);
    if (low.length)
      bad.push(
        `${r.colour}: ${low.map(([n, a, b]) => `${n} ${a - b}`).join(", ")}`,
      );
    return `${r.colour} top ${r.top}, lit side ${r.lit}, far side ${r.far}, under ${r.under}`;
  });
  return (
    `values (luminance 0..255): ${parts.join("; ")} | ` +
    (bad.length
      ? `steps UNDER ${step}: ${bad.join("; ")} (raise top or key, or lower ambient)`
      : `every step holds (at least ${step})`)
  );
}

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
  /** Names of a close-up or a flat colour that match no region: skipped, the sheet still made. */
  skipped: string[];
  /** How the close-up was framed in perspective views, when it was. */
  closeCamera: string | null;
  /** Where the key light comes from, in words. */
  light: string;
  /** The look's value-step check (`look.check` colours), or null. */
  values: string | null;
  /** The look's light probe (`look.probe`): sRGB per normal, or null. */
  probe: [number, number, number][] | null;
  /** How the normals were made (`shading`), with the edges of each kind; null for flat facets. */
  shading: string | null;
  /** The materials drawn (`materials`, `assign`), with their numbers; null without them. */
  materials: string | null;
  /** The normal map drawn (and what it cannot do at grazing angles), the exposure and surround when stated; null otherwise. */
  detail: string | null;
  /** The stated surround (preset and boxes) and the tone curve; null when neither is stated. */
  environment: string | null;
  /** The fit check per entry and model tile (`fit`); null without it. */
  fit: FitResult[] | null;
  /** Outline labels that did not fit beside their outline, listed under the row by number. */
  outlineKey: string[];
  /** Where the model's box centre was put on the reference picture, and from what. */
  placedAt: { at: [number, number]; by: string } | null;
  overlay: { gapPx: number; at: number[]; on: "model" | "reference" } | null;
  /** The reference's metres per picture pixel, when given. */
  referenceMpp: number | null;
  ms: number;
};

const MIN_TILE = 700;

/** Numbers as float32 or uint32 bytes for the studio page (sent as binary by the renderer). */
function numBytes(a: ArrayLike<number>, kind: "f32" | "u32"): Uint8Array {
  const typed = kind === "f32" ? Float32Array.from(a) : Uint32Array.from(a);
  return new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
}

function toWire(m: Mesh): WireMesh {
  return {
    positions: numBytes(m.positions, "f32"),
    indices: numBytes(m.indices, "u32"),
    faceColors: m.faceColors ? numBytes(m.faceColors, "f32") : null,
  };
}

function fromWire(w: WireMesh): Mesh {
  const f = (s: Bytes) => {
    const b = bytesOf(s);
    return new Float32Array(
      b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    );
  };
  const u = (s: Bytes) => {
    const b = bytesOf(s);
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

/** The names that match a region (as `regionTriangles` matches them) and those that do not. */
function knownRegions(
  mesh: Mesh,
  names: string[],
): { found: string[]; missing: string[] } {
  const all = mesh.regionNames ?? [];
  const hit = (n: string) => all.some((r) => regionMatches(r, n));
  return {
    found: names.filter(hit),
    missing: names.filter((n) => !hit(n)),
  };
}

function cssColour(c: string | V3, what: string): V3 {
  if (Array.isArray(c) && finite(c, 3) && c.every((v) => v >= 0 && v <= 1))
    return c;
  const s = typeof c === "string" ? c.trim() : "";
  const m6 = /^#([0-9a-f]{6})$/i.exec(s);
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m6)
    return [0, 2, 4].map(
      (i) => parseInt(m6[1].slice(i, i + 2), 16) / 255,
    ) as V3;
  if (m3)
    return [0, 1, 2].map((i) => parseInt(m3[1][i].repeat(2), 16) / 255) as V3;
  throw new Error(
    `look: ${what} colour ${JSON.stringify(c)} must be "#rrggbb", "#rgb" or [r, g, b] from 0 to 1`,
  );
}

/** Face colours with the stated flat colours laid over clay (or the mesh's own colours). */
function flatColours(
  mesh: Mesh,
  flat: NonNullable<SheetOptions["flat"]>,
  clay: string | undefined,
  skipped: string[],
): Float32Array {
  const T = mesh.indices.length / 3;
  const out = new Float32Array(T * 3);
  if (mesh.faceColors) out.set(Array.from(mesh.faceColors));
  else {
    let base: V3 = [0.706, 0.706, 0.706];
    try {
      if (clay) base = cssColour(clay, "clay");
    } catch {
      // a named CSS clay colour: the default grey under the flat colours
    }
    for (let t = 0; t < T; t++) out.set(base, t * 3);
  }
  for (const f of flat) {
    const names = Array.isArray(f.region) ? f.region : [f.region];
    const rgb = cssColour(f.colour, `flat ${names.join(", ")}`);
    const { found, missing } = knownRegions(mesh, names);
    skipped.push(...missing.map((n) => `flat ${n}`));
    if (!found.length) continue;
    for (const t of regionTriangles(mesh, found)) out.set(rgb, t * 3);
  }
  return out;
}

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
    let tris = regionTriangles(mesh, names);
    // a body joined with its mirror image: its two copies lie apart on both sides of x = 0;
    // the close-up frames the left (+x) copy (name "<body>:right" for the other one)
    const side = (t: number) => {
      let s = 0;
      for (let k = 0; k < 3; k++) {
        const x = mesh.positions[mesh.indices[t * 3 + k] * 3];
        s |= x > 1e-6 ? 1 : x < -1e-6 ? 2 : 0;
      }
      return s;
    };
    const sides = tris.map(side);
    if (
      sides.every((s) => s === 1 || s === 2) &&
      sides.includes(1) &&
      sides.includes(2)
    )
      tris = tris.filter((_, i) => sides[i] === 1);
    [lo, hi] = trianglesBox(mesh, tris);
  } else throw new Error("look: close needs a region name or a box");
  const pad = close.pad ?? 0;
  if (!(pad >= 0))
    throw new Error(`look: close pad ${pad} must be metres, 0 or more`);
  return {
    min: lo.map((v) => v - pad) as V3,
    max: hi.map((v) => v + pad) as V3,
  };
}

/** The sheet's normals for `shading`: the mesh as it is (flat), or with corner normals from its edges. */
function shadingOf(
  mesh: Mesh,
  shading: SheetOptions["shading"],
  mode: string,
): { mesh: Mesh; text: string | null } {
  if (shading === undefined || shading === "flat") return { mesh, text: null };
  if (shading !== "document" && (typeof shading !== "object" || !shading))
    throw new Error(
      `look: shading "${String(shading)}" is unknown; use "flat" (default), "document" or { soft, faceted, angle, least, border }`,
    );
  if (mode === "textured" && mesh.glb)
    throw new Error(
      "look: shading from the document needs the mesh's edges; a .glb brings its own normals (leave shading out)",
    );
  if (mesh.normals)
    return {
      mesh,
      text: "shading: the mesh's own corner normals (an exact solid's), kept",
    };
  const own: ShadingOptions = shading === "document" ? {} : shading;
  const o: ShadingOptions = mesh.softEdges?.length
    ? {
        ...own,
        soft: [...Array.from(mesh.softEdges), ...Array.from(own.soft ?? [])],
      }
    : own;
  const want = o.faceted;
  if (Array.isArray(want) && !mesh.regionNames)
    throw new Error(
      "look: shading faceted by name needs a mesh with regions (use fromRegionMesh), or faceted: true",
    );
  const missing = Array.isArray(want) ? knownRegions(mesh, want).missing : [];
  if (missing.length)
    throw new Error(
      `look: shading faceted "${missing.join('", "')}" matches no region (regions: ${(mesh.regionNames ?? []).slice(0, 12).join(", ")})`,
    );
  const { normals, counts } = documentNormals(
    mesh,
    o,
    Array.isArray(want)
      ? (r) => want.some((n) => regionMatches(r, n))
      : undefined,
  );
  return { mesh: { ...mesh, normals }, text: shadingText(counts) };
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
      const bytes = fs.readFileSync(file);
      // the cpu backend reads the file in Node (backends/gltf.ts), the page's loader otherwise
      if (rendererBackend() === "cpu") {
        const { glbLookMesh } = await import("../backends/gltf.ts");
        const g = glbLookMesh(new Uint8Array(bytes));
        return {
          positions: g.positions,
          indices: g.indices,
          faceColors: g.faceColors,
          glb: new Uint8Array(bytes),
          textured: g.textured,
        };
      }
      const r = await this.#start();
      const w = await r.loadGlb(bytes);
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
    // an empty list with a reference: the reference row only (the model is in it already)
    const views = (
      opts.views && opts.views.length
        ? opts.views
        : opts.views && opts.reference
          ? []
          : DEFAULT_VIEWS
    ).map(resolveView);
    const columns = Math.max(
      1,
      Math.min(opts.columns ?? 4, Math.max(1, views.length)),
    );
    let mode = opts.mode ?? (opts.colors ? "colors" : "clay");
    const skipped: string[] = [];
    if (opts.flat?.length) {
      if (!mesh.region || !mesh.regionNames)
        throw new Error(
          "look: flat colours by region need a mesh with regions (use fromRegionMesh)",
        );
      if (mode === "textured")
        throw new Error(
          "look: flat colours are for clay or colors sheets, not textured",
        );
      mesh = {
        ...mesh,
        faceColors: flatColours(mesh, opts.flat, opts.clay, skipped),
      };
      mode = "colors";
    }
    if (mode === "colors" && !mesh.faceColors)
      throw new Error(
        "look: colors was asked for, but the mesh has no faceColors; leave colors off for clay",
      );
    if (mode === "textured" && !mesh.glb && !mesh.texture)
      throw new Error(
        "look: the textured mode needs a mesh read from a .glb file (Studio.readMesh) or a surface texture (surface texturedMesh); use clay or colors",
      );
    if (mesh.texture && mesh.texture.uv.length !== mesh.indices.length * 2)
      throw new Error(
        `look: texture uv needs 6 values per triangle (${mesh.indices.length * 2}), got ${mesh.texture.uv.length}`,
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
    // materials that read: per triangle, with the studio's reflections
    const wantMats = !!(opts.materials || opts.assign?.length);
    let mats: ReturnType<typeof materialsOnMesh> | null = null;
    const reflect = opts.reflect ?? 1;
    if (wantMats) {
      if (mode === "textured")
        throw new Error(
          "look: materials are for clay or colors sheets; a textured mesh brings its own maps",
        );
      if (!(reflect >= 0 && reflect <= 3))
        throw new Error(`look: reflect ${reflect} must be 0 to 3 (default 1)`);
      mats = materialsOnMesh(mesh, {
        materials: opts.materials,
        assign: opts.assign,
      });
      skipped.push(...mats.skipped);
    }
    const refusedLines = (mats?.refused ?? []).map(
      (f) =>
        `material ${f.material}: NOT DRAWN on ${f.triangles} triangles (${f.why}); drawn as clay`,
    );
    const sh = shadingOf(
      mesh,
      opts.shading ?? (wantMats ? "document" : undefined),
      mode,
    );
    mesh = sh.mesh;

    // scale
    let scale: WireSheetRequest["scale"] = { mode: "fit" };
    if (typeof opts.scale === "number") {
      if (!(Number.isFinite(opts.scale) && opts.scale > 0))
        throw new Error(
          `look: scale must be "fit", "shared" or metres per pixel above 0 (e.g. 0.0005)`,
        );
      scale = { mode: "fixed", mpp: opts.scale };
    } else if (opts.scale === "shared") scale = { mode: "shared" };
    else if (opts.scale !== undefined && opts.scale !== "fit")
      throw new Error(
        `look: unknown scale "${opts.scale}"; use "fit", "shared" or metres per pixel`,
      );

    // light
    let light: (WireSheetRequest["light"] & { world?: boolean }) | undefined;
    const space = opts.light?.space ?? "camera";
    if (space !== "camera" && space !== "world")
      throw new Error(
        `look: light space "${String(space)}" is unknown; use "camera" (key relative to each view) or "world" (key fixed in x, y, z)`,
      );
    const keyName =
      opts.light?.key === undefined
        ? "upper_front_left"
        : typeof opts.light.key === "string"
          ? opts.light.key
          : `[${opts.light.key.join(", ")}]`;
    if (opts.light) {
      const ratio = opts.light.ratio;
      if (ratio !== undefined && !(ratio >= 0.5 && ratio <= 50))
        throw new Error(`look: light ratio ${ratio} is outside 0.5..50`);
      light = {
        key: resolveKey(opts.light.key ?? "upper_front_left"),
        ratio,
        world: space === "world",
      };
    }
    const look = lookOf(opts.look);
    // a key the sheet fixes in world axes is the look's key too
    if (look && space === "world" && light?.key)
      look.dir = (light.key as V3).map((v) => +v.toFixed(3)) as V3;
    const lightText =
      look && space !== "world"
        ? `light: ${lookText(look)}`
        : (space === "world"
            ? `light: key ${keyName} fixed in world axes (as seen in the front view), fill from each view's camera`
            : `light: key ${keyName} of each view's camera${opts.light?.ratio ? `, ratio ${opts.light.ratio}` : ""}`) +
          (look ? `; ${lookText(look)}` : "");

    // a close-up on names that match no region: those are skipped (named), the sheet still made
    let close = opts.close;
    if (close?.region && !close.box && mesh.regionNames) {
      const names = Array.isArray(close.region) ? close.region : [close.region];
      const { found, missing } = knownRegions(mesh, names);
      skipped.push(...missing.map((n) => `close ${n}`));
      close = found.length ? { ...close, region: found } : undefined;
    }
    const focus = close ? closeBox(mesh, close) : null;
    const margin = opts.close?.margin ?? 0.1;
    if (opts.close && !(margin >= 0 && margin < 0.9))
      throw new Error(
        `look: close margin ${margin} must be a share of the tile from 0 to 0.9 (default 0.1)`,
      );
    // a close-up in perspective: aim a camera given by az, el (and fov) at the box
    let closeCamera: string | null = null;
    if (focus)
      for (let i = 0; i < views.length; i++) {
        const c = views[i].camera;
        if (!c) continue;
        if (c.position || c.matrix)
          throw new Error(
            `look: a close-up cannot reframe view "${views[i].name}": its camera is fixed by ${c.matrix ? "a matrix" : "a position"}. Give the camera as fov, az, el (it is then aimed at the box), or leave the close-up out`,
          );
        const ctr = focus.min.map((v, a) => (v + focus.max[a]) / 2) as V3;
        const r =
          Math.hypot(
            focus.max[0] - focus.min[0],
            focus.max[1] - focus.min[1],
            focus.max[2] - focus.min[2],
          ) / 2;
        const half = (((c.fov ?? 40) * Math.PI) / 180) * 0.5;
        const distance = r / Math.sin(half) / (1 - margin);
        views[i] = {
          ...views[i],
          camera: { ...c, target: ctr, distance },
        };
        closeCamera = `camera aimed at the box centre [${ctr.map((v) => +v.toFixed(4)).join(", ")}] m from ${+distance.toFixed(3)} m`;
      }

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

    // see-through regions: region materials named "glass"
    let glassTris: number[] = [];
    if (mesh.regionMaterials && mesh.region && mesh.regionNames) {
      const glass = new Set<number>();
      mesh.regionNames.forEach((n, i) => {
        if (mesh.regionMaterials?.[n] === "glass") glass.add(i);
      });
      for (let t = 0; t < mesh.region.length; t++)
        if (glass.has(mesh.region[t])) glassTris.push(t);
    }
    // a glTF file brings its own materials; a surface texture keeps its glass regions see-through
    if (mode === "textured" && !mesh.texture) glassTris = [];
    // with materials, glass is a material's transmission
    if (mats) glassTris = [];

    const req: WireSheetRequest & {
      look?: LookLight | null;
      normals?: Bytes | null;
      glass?: Bytes | null;
      materials?: {
        list: ReturnType<typeof materialsOnMesh>["list"];
        of: Bytes;
        reflect: number;
      } | null;
      seams?: Bytes | null;
      texture?: {
        uv: Bytes;
        baseColor: Bytes;
        metallicRoughness: Bytes | null;
        emissive: Bytes | null;
        occlusion: number;
        environment: boolean;
      } | null;
    } = {
      ...toWire(mesh),
      normals:
        mesh.normals &&
        (mode !== "textured" ||
          (sh.text && !mesh.glb) ||
          (!!mesh.texture?.tangents && !mesh.glb))
          ? numBytes(mesh.normals, "f32")
          : null,
      glass: glassTris.length ? numBytes(glassTris, "u32") : null,
      materials: mats
        ? { list: mats.list, of: numBytes(mats.of, "u32"), reflect }
        : null,
      useColors: mode === "colors",
      clay: opts.clay,
      edges,
      hardEdges: mesh.hardEdges ? numBytes(mesh.hardEdges, "u32") : null,
      seams: opts.seams?.length
        ? numBytes(
            opts.seams.flatMap((l) =>
              l.slice(1).flatMap((p, i) => [...l[i], ...p]),
            ),
            "f32",
          )
        : null,
      regions:
        mesh.region && (wireMarks.regions || opts.fit?.length)
          ? numBytes(mesh.region, "u32")
          : null,
      marks: wireMarks,
      faults: wireFaults,
      light,
      look,
      scale,
      focus: focus ? ({ ...focus, margin } as typeof focus) : null,
      glb: mode === "textured" && mesh.glb ? mesh.glb : undefined,
      textured: mode === "textured",
      texture:
        mode === "textured" && mesh.texture && !mesh.glb
          ? {
              uv: numBytes(mesh.texture.uv, "f32"),
              baseColor: mesh.texture.baseColor,
              metallicRoughness: mesh.texture.metallicRoughness
                ? mesh.texture.metallicRoughness
                : null,
              emissive: mesh.texture.emissive ? mesh.texture.emissive : null,
              occlusion: mesh.texture.occlusion ?? 0,
              environment: mesh.texture.environment !== false,
              ...(mesh.texture.height
                ? {
                    height: mesh.texture.height,
                    heightRange: mesh.texture.heightRange ?? 0,
                  }
                : {}),
              ...(mesh.texture.normal
                ? {
                    normal: mesh.texture.normal,
                  }
                : {}),
              ...(mesh.texture.repeat ? { repeat: true } : {}),
              ...(mesh.texture.alphaTest !== undefined
                ? { alphaTest: mesh.texture.alphaTest }
                : {}),
            }
          : null,
      views: views as WireView[],
      tile,
      band: 40,
      gap: 8,
      columns,
    };
    // the normal map in a clay, colours or materials sheet; the exposure and the surround
    const detailParts: string[] = [];
    const wantDetail = opts.detail !== undefined && opts.detail !== false;
    const wire = req as unknown as Record<string, unknown>;
    // stated shading: the normal map read in the bake's own tangents (the file's), not screen ones
    const tangents = mesh.texture?.tangents;
    if (tangents && mesh.normals && !mesh.glb) {
      if (tangents.length !== mesh.indices.length * 4)
        throw new Error(
          `look: texture tangents need 12 values per triangle (${mesh.indices.length * 4}), got ${tangents.length}`,
        );
      wire.tangents = numBytes(tangents, "f32");
      detailParts.push(
        "stated shading: corner normals and the bake's tangents (the normal map read as the export writes it)",
      );
    }
    if (wantDetail) {
      const tex = mesh.texture;
      if (!tex?.normal)
        throw new Error(
          "look: detail asks for the mesh's normal map, but it has none; give the textured mesh (surface texturedMesh of maps with relief or a baked layer)",
        );
      const ao =
        typeof opts.detail === "object" ? (opts.detail.occlusion ?? 0.6) : 0.6;
      if (!(ao >= 0 && ao <= 1))
        throw new Error(`look: detail occlusion ${ao} must be 0 to 1`);
      if (mode !== "textured")
        wire.detail = {
          uv: numBytes(tex.uv, "f32"),
          normal: tex.normal,
          metallicRoughness:
            ao > 0 && tex.metallicRoughness ? tex.metallicRoughness : null,
          occlusion: ao,
        };
      detailParts.push(
        `the normal map drawn ${mats ? "on the materials" : `in the ${mode} sheet`}${ao > 0 && tex.metallicRoughness ? `, its occlusion at ${ao}` : ""}`,
      );
    }
    if (opts.exposure !== undefined) {
      const ex = opts.exposure;
      if (!(typeof ex === "number" && ex >= 0.05 && ex <= 4))
        throw new Error(
          `look: exposure ${String(ex)} must be a number from 0.05 to 4 (default 1)`,
        );
      wire.exposure = ex;
      detailParts.push(
        `exposure ${ex} (every light and reflection times it; default 1)`,
      );
    }
    if (opts.surround !== undefined) {
      if (opts.surround !== "studio" && opts.surround !== "dark")
        throw new Error(
          `look: surround "${String(opts.surround)}" is not "studio" (default) or "dark"`,
        );
      wire.surround = opts.surround;
      detailParts.push(`surround ${opts.surround} (default studio)`);
    }
    // the stated surround and the tone curve (both off by default: the request is as before)
    const envParts: string[] = [];
    if (opts.environment !== undefined) {
      wire.environment = wireEnvironment(opts.environment);
      envParts.push(environmentText(opts.environment));
      if (look && (look.exposure ?? 1) !== 1)
        envParts.push(
          `the look's exposure ${look.exposure} acts on the reflections of the surround as on its lights`,
        );
    }
    const knee = toneOf(opts.tone, opts.environment !== undefined);
    if (knee !== null) wire.tone = knee;
    if (opts.environment !== undefined || opts.tone !== undefined)
      envParts.push(toneText(knee, opts.tone !== undefined));
    // the fit check: the model regions as region indices, measured on the page per model tile
    const fitEntries = opts.fit ?? [];
    if (fitEntries.length) {
      if (!mesh.region || !mesh.regionNames)
        throw new Error(
          "look: fit by region needs a mesh with regions (use fromRegionMesh)",
        );
      const names = mesh.regionNames;
      wire.fit = fitEntries.map((e, k) => {
        const want = Array.isArray(e?.region) ? e.region : [e?.region];
        if (!want.length || !want.every((w) => typeof w === "string" && w))
          throw new Error(
            `look: fit entry ${k + 1} needs region: a region name or names (as regionMatches takes them)`,
          );
        const ids: number[] = [];
        names.forEach((r, i) => {
          if (want.some((w) => regionMatches(r, w))) ids.push(i);
        });
        if (!ids.length)
          throw new Error(
            `look: fit entry ${k + 1}: region ${want.join(", ")} matches no region (regions: ${names.slice(0, 12).join(", ")}${names.length > 12 ? ", ..." : ""})`,
          );
        return { ids };
      });
    }
    const drawsNormal =
      wantDetail ||
      (mode === "textured" && !!mesh.texture?.normal && !mesh.glb);
    if (drawsNormal) {
      const g = grazingShare(mesh, views);
      if (g)
        detailParts.push(
          `a normal map shades the surface but does not notch the outline: ${g.share} % of the area seen in view ${g.view} is turned over 70 degrees from the camera, where its detail flattens (keep deep detail as geometry)`,
        );
    }
    const detailText = detailParts.length ? detailParts.join("; ") : null;
    let referenceMpp: number | null = null;
    let placedAt: Sheet["placedAt"] = null;
    let refFile: string | null = null;
    if (opts.reference) {
      const ref = referenceOf(opts.references, opts.reference);
      refFile = ref.file;
      if (ref.opacity !== undefined && !(ref.opacity >= 0 && ref.opacity <= 1))
        throw new Error("look: reference opacity is 0 to 1");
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
      const refView = resolveView(ref.view);
      let atPic = ref.at;
      if (ref.origin) {
        if (ref.at)
          throw new Error(
            "look: give the reference origin (picture pixel of the world origin) or at (of the model's box centre), not both",
          );
        if (!finite(ref.origin, 2))
          throw new Error("look: reference origin needs [x, y] picture pixels");
        if (refView.camera)
          throw new Error(
            "look: a reference origin needs an orthographic view; a camera places the model itself",
          );
        if (referenceMpp === null)
          throw new Error(
            "look: a reference origin needs the picture's scale: mpp or length",
          );
        const f = meshFacts(mesh);
        const c = f.min.map((v, a) => v + f.size[a] / 2) as V3;
        atPic = originToAt(
          ref.origin,
          c,
          refView.az ?? 0,
          refView.el ?? 0,
          referenceMpp,
          !!ref.flip,
        );
      }
      if (atPic && !refView.camera)
        placedAt = {
          at: [atPic[0], atPic[1]],
          by: ref.origin
            ? `(from the world origin at picture (${ref.origin.join(", ")}))`
            : "(as given by at: the picture pixel of the model's box centre, not of the world origin; origin takes that)",
        };
      const at = atPic
        ? ([
            atPic[0] - (ref.crop?.[0] ?? 0),
            atPic[1] - (ref.crop?.[1] ?? 0),
          ] as number[])
        : undefined;
      const outlines = (ref.outlines ?? []).map((o) => {
        if (
          !Array.isArray(o.points) ||
          o.points.length < 2 ||
          !o.points.every((p) => finite(p, 2))
        )
          throw new Error(
            `look: outline "${o.name}" needs at least two points [x, y] in picture pixels`,
          );
        return {
          name: o.name,
          label: o.label ?? o.name,
          points: o.points.map((p) => [
            p[0] - (ref.crop?.[0] ?? 0),
            p[1] - (ref.crop?.[1] ?? 0),
          ]),
          closed: o.closed !== false,
          colour: o.colour ?? "#ff9a1f",
          dashed: !!o.dashed,
        };
      });
      (req as { referenceExtra?: unknown }).referenceExtra = {
        outlines,
        gap: ref.gap !== false,
        overlay: ref.overlay,
        hidden: ref.hidden ?? "faint",
        opacity: ref.opacity,
      };
      req.reference = {
        data: fs.readFileSync(ref.file),
        mime,
        crop: ref.crop,
        flip: ref.flip,
        height: tile,
        view: refView as WireView,
        mpp: referenceMpp ?? undefined,
        at,
      };
    }
    // the picture side of each fit entry, before the render (a missing file fails early)
    const fitPictures: FitStats[] = [];
    for (const [k, e] of fitEntries.entries()) {
      const file = e.picture?.file ?? refFile;
      if (!file)
        throw new Error(
          `look: fit entry ${k + 1} needs picture.file, or a reference on the sheet`,
        );
      if (!fs.existsSync(file))
        throw new Error(`look: fit entry ${k + 1}: no picture at ${file}`);
      fitPictures.push(await pictureStats(file, e.picture));
    }
    const r = await this.#start();
    // the cpu backend draws clay and colour sheets itself; the rest still goes to the browser
    const cpu = r.cpu;
    // a .glb's own images (any format the file holds), decoded in Node for the cpu renderer
    const wr = req as {
      glb?: Uint8Array;
      textured?: boolean;
      texture?: unknown;
      glbImages?: unknown;
    };
    if (cpu && wr.glb && wr.textured && !wr.texture) {
      const { glbLookMesh } = await import("../backends/gltf.ts");
      const { decodeRgba } = await import("../backends/picture.ts");
      const gs = glbLookMesh(wr.glb).surface;
      const used = new Set(gs.textures);
      const ims = gs.images;
      wr.glbImages = await Promise.all(
        ims.map((im, i) => (im && used.has(i) ? decodeRgba(im.data) : null)),
      );
    }
    // the reference crop, decoded and scaled in Node for the cpu renderer
    if (cpu && req.reference)
      (req as { referencePixels?: unknown }).referencePixels =
        await referencePixels(req);
    const out =
      cpu && cpuUnsupported(req as never) === null
        ? cpuSheet(req as never, cpu)
        : await r.sheet(req);
    let fit: FitResult[] | null = null;
    if (fitEntries.length) {
      fit = [];
      for (const t of out.tiles as (TileRect & { fit?: FitStats[] })[]) {
        if (!t.fit) continue;
        fitEntries.forEach((e, k) => {
          if (e.view !== undefined && e.view !== t.name) return;
          const want = Array.isArray(e.region) ? e.region : [e.region];
          fit!.push(
            fitResult(
              e.name ?? want.join(", "),
              t.name,
              fitPictures[k],
              t.fit![k],
            ),
          );
        });
      }
    }
    const ortho = out.tiles.filter(
      (t) => t.mpp && t.name !== "reference" && t.name !== "overlay",
    );
    return {
      png: bytesOf(out.png),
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
      skipped: [
        ...skipped.map(
          (s) =>
            `${s}: no region of that name (regions: ${(mesh.regionNames ?? []).slice(0, 12).join(", ")}${(mesh.regionNames?.length ?? 0) > 12 ? ", ..." : ""})`,
        ),
        ...refusedLines,
      ],
      closeCamera,
      light: lightText,
      values: (out as unknown as { values?: unknown }).values
        ? valueStepText(
            (
              out as unknown as {
                values: Parameters<typeof valueStepText>[0];
              }
            ).values,
            look?.step ?? 12,
          )
        : null,
      probe:
        (out as { probe?: [number, number, number][] | null }).probe ?? null,
      shading: sh.text,
      materials: mats
        ? materialsText(mats, reflect, opts.environment !== undefined)
        : null,
      detail: detailText,
      environment: envParts.length ? envParts.join("; ") : null,
      fit,
      outlineKey: (out as { outlineKey?: string[] }).outlineKey ?? [],
      placedAt,
      overlay: out.overlay ?? null,
      referenceMpp,
      ms: Math.round(performance.now() - t0),
    };
  }

  /** Decodes a picture to RGBA (for measuring sheets). */
  async decode(
    png: Uint8Array,
  ): Promise<{ width: number; height: number; rgba: Uint8Array }> {
    // the cpu backend decodes in Node (backends/picture.ts), the page otherwise
    if (rendererBackend() === "cpu") {
      const { decodeRgba } = await import("../backends/picture.ts");
      return await decodeRgba(png);
    }
    const r = await this.#start();
    const d = await r.decode(png);
    return {
      width: d.width,
      height: d.height,
      rgba: bytesOf(d.rgba),
    };
  }

  /** Encodes RGBA to PNG (for tests that make their own pictures). */
  async encode(
    width: number,
    height: number,
    rgba: Uint8Array,
  ): Promise<Uint8Array> {
    if (rendererBackend() === "cpu") {
      const { encodeRgba } = await import("../backends/picture.ts");
      return encodeRgba(width, height, rgba);
    }
    const r = await this.#start();
    return bytesOf(await r.encode(width, height, rgba));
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

/**
 * Picture pixel of the model's box centre `c` (metres), from the picture pixel of the world
 * origin, for an orthographic view at `mpp` metres per picture pixel. A mirrored picture runs
 * right to left.
 */
export function originToAt(
  origin: [number, number],
  c: V3,
  az: number,
  el: number,
  mpp: number,
  mirrored: boolean,
): [number, number] {
  const a = (az * Math.PI) / 180;
  const e = (el * Math.PI) / 180;
  const toCam: V3 = [
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  ];
  const right: V3 = [Math.cos(a), 0, -Math.sin(a)];
  const up: V3 = [
    toCam[1] * right[2] - toCam[2] * right[1],
    toCam[2] * right[0] - toCam[0] * right[2],
    toCam[0] * right[1] - toCam[1] * right[0],
  ];
  const ul = Math.hypot(...up) || 1;
  const dr = c[0] * right[0] + c[1] * right[1] + c[2] * right[2];
  const du = (c[0] * up[0] + c[1] * up[1] + c[2] * up[2]) / ul;
  return [origin[0] + ((mirrored ? -1 : 1) * dr) / mpp, origin[1] - du / mpp];
}

/**
 * The view where most of the area seen is turned more than 70 degrees from the camera (a normal
 * map flattens there and the outline shows no detail): its name and that share in %; null when no
 * view's direction is known.
 */
export function grazingShare(
  mesh: Mesh,
  views: View[],
): { view: string; share: number } | null {
  const P = mesh.positions,
    I = mesh.indices;
  const c = [0, 0, 0];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) c[a] += P[i + a] / (P.length / 3);
  let best: { view: string; share: number } | null = null;
  for (const v of views) {
    let d: number[] | null = null;
    const cam = v.camera;
    const angles = (az: number, el: number) => {
      const a = (az * Math.PI) / 180,
        e = (el * Math.PI) / 180;
      return [
        Math.sin(a) * Math.cos(e),
        Math.sin(e),
        Math.cos(a) * Math.cos(e),
      ];
    };
    if (cam?.matrix) d = [cam.matrix[8], cam.matrix[9], cam.matrix[10]];
    else if (cam?.position) {
      const t = cam.target ?? c;
      d = [0, 1, 2].map((k) => cam.position![k] - t[k]);
    } else if (cam && cam.az !== undefined && cam.el !== undefined)
      d = angles(cam.az, cam.el);
    else if (v.az !== undefined && v.el !== undefined) d = angles(v.az, v.el);
    if (!d) continue;
    const dl = Math.hypot(d[0], d[1], d[2]) || 1;
    d = d.map((x) => x / dl);
    let seen = 0,
      graze = 0;
    const cos70 = Math.cos((70 * Math.PI) / 180);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3,
        b = I[t + 1] * 3,
        q = I[t + 2] * 3;
      const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
      const e2 = [P[q] - P[a], P[q + 1] - P[a + 1], P[q + 2] - P[a + 2]];
      const n = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const area = Math.hypot(n[0], n[1], n[2]);
      if (!(area > 0)) continue;
      const f = (n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) / area;
      if (f <= 0) continue;
      seen += area;
      if (f < cos70) graze += area;
    }
    if (!(seen > 0)) continue;
    const share = Math.round((100 * graze) / seen);
    if (!best || share > best.share) best = { view: v.name, share };
  }
  return best;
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
  const closeCam = sheet.closeCamera ? ` (${sheet.closeCamera})` : "";
  let line = `${out} | sheet ${sheet.width}x${sheet.height} px: model ${x} x ${y} x ${z} m, ${sheet.facts.triangles} triangles, views ${sheet.views.map((v) => v.name).join(" ")}${ref} | ${scale}${close}${closeCam} | ${sheet.light}${sheet.materials ? ` | ${sheet.materials}` : ""}${sheet.shading ? ` | ${sheet.shading}` : ""}${sheet.detail ? ` | ${sheet.detail}` : ""}${sheet.environment ? ` | ${sheet.environment}` : ""}`;
  if (sheet.placedAt)
    line += ` | model box centre at picture (${Math.round(sheet.placedAt.at[0])}, ${Math.round(sheet.placedAt.at[1])}) ${sheet.placedAt.by}`;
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
  if (sheet.outlineKey.length)
    lines.push(`outline labels under the row: ${sheet.outlineKey.join(", ")}`);
  for (const f of sheet.fit ?? []) lines.push(f.text);
  const faults = sheet.marks.filter((m) => m.kind === "fault");
  if (faults.length)
    lines.push(
      `faults (red): ${faults.map((m) => `${m.n} ${m.name}`).join("; ")}`,
    );
  return lines.join("\n");
}
