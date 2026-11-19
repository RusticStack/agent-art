// Renderer backend: the look sheets' renderer (package B6c of the OPT18 plan: the browser backend
// and its studio page are gone). Every sheet is drawn by the Rust CPU renderer (native/render, its
// WASM file where no native addon loads) through src/core3d/look/compose.ts; this file holds the
// wire shapes, the backend choice and a Renderer that hands callers the CPU renderer.
import { kernels, kernelStatus } from "./kernels.ts";
import type { RasterKernels } from "./kernels.ts";

/** Binary data on the wire: bytes, or base64 text from older callers. */
export type Bytes = Uint8Array | string;
/** The wire shapes of a look sheet request and its answer (src/core3d/look/compose.ts). */
export type WireMesh = {
  positions: Bytes;
  indices: Bytes;
  faceColors: Bytes | null;
};
/** A perspective camera in metres (world = the mesh's own coordinates). */
export type WireCamera = {
  fov?: number;
  position?: number[];
  target?: number[];
  az?: number;
  el?: number;
  distance?: number;
  /** Camera to world, 16 numbers, column-major. */
  matrix?: number[];
  /** Projection, 16 numbers, column-major (replaces fov). */
  projection?: number[];
};
export type WireView = {
  name: string;
  az?: number;
  el?: number;
  camera?: WireCamera;
};
export type WireMarks = {
  regions?: { n: number; region: number }[];
  landmarks?: { n: number; at: number[] }[];
  edges?: { n: number; points: number[][] }[];
};
export type WireSheetRequest = WireMesh & {
  useColors: boolean;
  clay?: string;
  edges?: "feature" | "hard" | "both" | "none";
  hardEdges?: Bytes | null;
  regions?: Bytes | null;
  marks?: WireMarks;
  faults?: { n: number; tris: number[] }[];
  light?: { key?: number[]; ratio?: number };
  scale?: { mode: "fit" | "shared" | "fixed"; mpp?: number };
  focus?: { min: number[]; max: number[] } | null;
  glb?: Bytes;
  textured?: boolean;
  views: WireView[];
  tile: number;
  band: number;
  gap: number;
  columns: number;
  reference?: {
    data: Bytes;
    mime: string;
    crop?: number[];
    flip?: boolean;
    height?: number;
    view: WireView;
    mpp?: number;
    at?: number[];
  };
};
export type TileRect = {
  name: string;
  az?: number;
  el?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Metres per pixel (orthographic tiles), null in perspective. */
  mpp?: number | null;
  /** Marks drawn in this tile: number and tile pixel. */
  marks?: { n: number; x: number; y: number }[];
};
export type WireSheet = {
  png: Uint8Array;
  width: number;
  height: number;
  tiles: TileRect[];
  backdrop: string;
  /** With a reference at a known scale: the largest outline gap, in reference pixels. */
  overlay?: { gapPx: number; at: number[]; on: "model" | "reference" } | null;
};

/** Bytes from a wire field: a Uint8Array, or base64 text. */
export function bytesOf(b: Bytes): Uint8Array {
  return typeof b === "string" ? new Uint8Array(Buffer.from(b, "base64")) : b;
}

/**
 * The renderer backends by name: "cpu" only, the Rust CPU renderer (native/render). "browser"
 * (headless Chromium with three.js) was removed in package B6c.
 */
export const RENDERER_BACKENDS = ["cpu"] as const;
export type RendererBackend = (typeof RENDERER_BACKENDS)[number];

/** The backend named by AGENT_ART_RENDERER (unset or empty: "cpu"). Any other name throws. */
export function rendererBackend(
  env: Record<string, string | undefined> = process.env,
): RendererBackend {
  const v = (env.AGENT_ART_RENDERER ?? "").trim().toLowerCase();
  if (!v || v === "cpu") return "cpu";
  throw new Error(
    v === "browser"
      ? 'renderer: the browser backend was removed (every look sheet is drawn by the CPU renderer); unset AGENT_ART_RENDERER or set it to "cpu"'
      : `renderer: unknown backend "${v}" in AGENT_ART_RENDERER; known: ${RENDERER_BACKENDS.join(", ")}`,
  );
}

/** The CPU renderer, or an error naming how to build it. */
function rasterOrThrow(): RasterKernels {
  const r = kernels()?.raster;
  if (!r)
    throw new Error(
      `renderer: the look sheets need the native renderer, and ${kernelStatus().note}. Build it with: node scripts/build-native.mjs`,
    );
  return r;
}

export class Renderer {
  /** The backend this renderer draws with, fixed when it starts. */
  backend: RendererBackend | null = null;

  async start(): Promise<void> {
    if (this.backend) return;
    const b = rendererBackend();
    rasterOrThrow();
    this.backend = b;
  }

  /** The CPU renderer. */
  get cpu(): RasterKernels {
    if (!this.backend)
      throw new Error("renderer: not started; call start() first");
    return rasterOrThrow();
  }

  async close(): Promise<void> {
    this.backend = null;
  }
}
