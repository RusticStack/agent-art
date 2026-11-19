// Environments of the CPU renderer (package B4): the studio page's three surrounds as base cubes
// (6 faces of 256 px, linear rgb, the face convention of native/render/src/pbr.rs `texel_dir`),
// prefiltered by the renderer and kept in a cache under the shared home's `cache/render-env`,
// keyed by the surround's hash and the renderer's interface version.
//
// - "studio": the textured mode's small studio (studio.js `studioEnvironment`): a dome bright
//   overhead, a grey horizon, a dark floor, two soft boxes.
// - "reflect": the materials' generated studio (studio.js `reflectEnvironment`).
// - a stated surround (look/environment.ts `environmentRadiance`), in its own space.
// The page's pre-blur (0.02 and 0.01 rad) is not copied (render-spec: no pre-blur).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { RasterKernels } from "../backends/kernels.ts";
import { RENDER_ABI } from "../backends/kernels.ts";
import { environmentRadiance } from "./environment.ts";
import type { WireEnvironment } from "./environment.ts";

type V3 = [number, number, number];
export const ENV_SIZE = 256;
/** Bumped with any change to the base cubes or the prefilter's output layout. */
const ENV_VERSION = 1;

/** pbr.rs `texel_dir`. */
export function texelDir(face: number, x: number, y: number, s: number): V3 {
  const a = (2 * (x + 0.5)) / s - 1;
  const b = (2 * (y + 0.5)) / s - 1;
  const d: V3 =
    face === 0
      ? [1, -b, -a]
      : face === 1
        ? [-1, -b, a]
        : face === 2
          ? [a, 1, b]
          : face === 3
            ? [a, -1, -b]
            : face === 4
              ? [a, -b, 1]
              : [-a, -b, -1];
  const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
  return [d[0] / l, d[1] / l, d[2] / l];
}

type Box = { c: V3; x: V3; y: V3; n: V3; hw: number; hh: number; v: number };
/** A plane of w x h at `at`, turned to face the origin (three's lookAt for a mesh). */
function box(w: number, h: number, at: V3, v: number): Box {
  const l = Math.hypot(at[0], at[1], at[2]);
  const z: V3 = [-at[0] / l, -at[1] / l, -at[2] / l];
  let x: V3 = [z[2], 0, -z[0]]; // cross((0, 1, 0), z)
  let xl = Math.hypot(x[0], x[1], x[2]);
  if (xl < 1e-9) {
    x = [1, 0, 0];
    xl = 1;
  }
  x = [x[0] / xl, x[1] / xl, x[2] / xl];
  const y: V3 = [
    z[1] * x[2] - z[2] * x[1],
    z[2] * x[0] - z[0] * x[2],
    z[0] * x[1] - z[1] * x[0],
  ];
  return { c: at, x, y, n: z, hw: w / 2, hh: h / 2, v };
}
/** The value of the nearest soft box hit by the ray from the origin along d, or -1. */
function boxValue(boxes: Box[], d: V3): number {
  let best = Infinity,
    val = -1;
  for (const b of boxes) {
    const dn = -(d[0] * b.n[0] + d[1] * b.n[1] + d[2] * b.n[2]);
    if (dn <= 0) continue;
    const t = -(b.c[0] * b.n[0] + b.c[1] * b.n[1] + b.c[2] * b.n[2]) / dn;
    if (!(t > 0) || t >= best) continue;
    const q: V3 = [d[0] * t - b.c[0], d[1] * t - b.c[1], d[2] * t - b.c[2]];
    const u = q[0] * b.x[0] + q[1] * b.x[1] + q[2] * b.x[2];
    const v = q[0] * b.y[0] + q[1] * b.y[1] + q[2] * b.y[2];
    if (Math.abs(u) <= b.hw && Math.abs(v) <= b.hh) {
      best = t;
      val = b.v;
    }
  }
  return val;
}

const STUDIO_BOXES = [
  box(5, 3.5, [-4.5, 6, 5.5], 4.0),
  box(1.2, 7, [6, 3, -5], 2.2),
];
const REFLECT_BOXES = [
  box(4.5, 3.2, [-4.5, 6, 5.5], 5.0),
  box(1.0, 6.5, [6, 2.5, -5], 3.0),
  box(3.5, 3.5, [0, 9.2, 0], 1.6),
];

export type EnvKind =
  | { kind: "studio" }
  | { kind: "reflect" }
  | { kind: "stated"; spec: WireEnvironment };

function radiance(e: EnvKind, d: V3): V3 {
  if (e.kind === "stated") return environmentRadiance(e.spec, d);
  const y = d[1];
  const boxes = e.kind === "studio" ? STUDIO_BOXES : REFLECT_BOXES;
  const b = boxValue(boxes, d);
  if (b >= 0) return [b, b, b];
  let v: number, k: number;
  if (e.kind === "studio") {
    v = y > 0 ? 0.32 + 0.55 * Math.pow(y, 0.7) : 0.32 + 0.24 * y;
    k = 1.02;
  } else {
    const band = Math.exp(-((y - 0.02) ** 2) / (2 * 0.03 ** 2));
    v =
      (y < 0 ? 0.1 + 0.12 * (1 + y) : 0.2 + 0.2 * Math.pow(y, 0.8)) +
      1.2 * band;
    k = 1.03;
  }
  return [v, v, v * k];
}

/** The base cube of a surround: 6 x 256 x 256 rgb, linear. */
export function baseCube(e: EnvKind): Float32Array {
  const s = ENV_SIZE;
  const out = new Float32Array(6 * s * s * 3);
  for (let f = 0; f < 6; f++)
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const c = radiance(e, texelDir(f, x, y, s));
        out.set(c, ((f * s + y) * s + x) * 3);
      }
  return out;
}

const memo = new Map<string, Float32Array>();

/**
 * <home>/cache/render-env: home from the argument (the Engine's `sharedHome`, A1's store seam:
 * the prefilter belongs to the top home, never to a project's store), else AGENT_ART_HOME,
 * else ~/.agent-art, as the other core3d caches (surface, hard-build).
 */
export function renderEnvDir(home?: string): string {
  const h =
    home ?? process.env.AGENT_ART_HOME ?? path.join(os.homedir(), ".agent-art");
  return path.join(h, "cache", "render-env");
}

/**
 * The prefiltered surround, from memory, the disk cache or a new prefilter (then stored).
 * `home`: the shared home whose cache holds it (default as `renderEnvDir`).
 */
export function prefiltered(
  e: EnvKind,
  raster: RasterKernels,
  opt: { threads?: number; disk?: boolean; home?: string } = {},
): { env: Float32Array; cold: boolean } {
  const key = createHash("sha256")
    .update(JSON.stringify({ e, v: ENV_VERSION, abi: RENDER_ABI }))
    .digest("hex")
    .slice(0, 24);
  const m = memo.get(key);
  if (m) return { env: m, cold: false };
  const file = path.join(renderEnvDir(opt.home), `${key}.f32`);
  const disk = opt.disk !== false;
  if (disk && fs.existsSync(file)) {
    const b = fs.readFileSync(file);
    const env = new Float32Array(b.byteLength / 4);
    new Uint8Array(env.buffer).set(b);
    memo.set(key, env);
    return { env, cold: false };
  }
  const env = raster.prefilter(baseCube(e), { threads: opt.threads });
  memo.set(key, env);
  if (disk) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(
        tmp,
        new Uint8Array(env.buffer, env.byteOffset, env.byteLength),
      );
      fs.renameSync(tmp, file);
    } catch {
      // a cache that cannot be written is only slower
    }
  }
  return { env, cold: true };
}

/** Forget the in-memory surrounds (tests and measures of the cold path). */
export function forgetEnvironments(): void {
  memo.clear();
}
