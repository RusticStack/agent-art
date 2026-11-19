// The numeric kernel library (`native/kernels`, Rust): one source, three ways to run.
//   native  a Node addon (napi-rs) for this platform: dist/native/kernels.<platform>.node
//   wasm    one WebAssembly module for every platform: dist/native/kernels.wasm
//   js      the TypeScript reference beside each caller (no file needed)
// `kernels()` picks native, then WASM, then null (the caller runs its TypeScript).
// AGENT_ART_KERNELS=native|wasm|js forces one; a forced mode that cannot load throws.
// AGENT_ART_NATIVE_DIR names the folder of the files (default: dist/native beside the sources,
// or native/ beside the bundle).
//
// Identity: every kernel does the TypeScript's f64 operations in the same order, so the three
// modes give the same bits (docs/architecture/identity.md, "Native kernels"). Inputs are typed
// arrays; the native addon reads and writes them in place, the WASM module copies them into its
// memory and back.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import os from "node:os";
import { fileURLToPath } from "node:url";

/** The interface version both binaries must report (`ABI` in native/kernels/src/lib.rs). */
export const KERNEL_ABI = 3;

export type KernelMode = "native" | "wasm" | "js";

/** Crossing hits in report order: triangle pairs [a, b], coplanar flags, points (metres). */
export interface CrossHits {
  count: number;
  pairs: Uint32Array;
  coplanar: Uint8Array;
  at: Float64Array;
}

/** One linear blend skinning call (see `skinCorrectedAt` in rig/corrective.ts). */
export interface SkinArgs {
  rest: Float64Array;
  /** Corrective offsets packed one after another, each the length of `rest`. */
  offsets: Float64Array;
  /** One weight per corrective (0 or NaN: off). */
  weights: Float64Array;
  joints: Int16Array;
  shares: Float64Array;
  /** Rest-to-posed rotation per bone, x y z w. */
  boneQ: Float64Array;
  /** Rest-to-posed translation per bone. */
  boneT: Float64Array;
  /** Vertices to skin; null skins all. */
  verts: Uint32Array | null;
}

export interface Kernels {
  mode: "native" | "wasm";
  /** Self-intersections of one mesh (checkMesh's pass); welds itself when `weld` is omitted. */
  crossings(P: Float64Array, T: Uint32Array, weld?: Uint32Array): CrossHits;
  /** Self-intersections of A and B joined (A first, B's indices after A's vertices). */
  crossingsTwo(
    PA: Float64Array,
    TA: Uint32Array,
    PB: Float64Array,
    TB: Uint32Array,
  ): CrossHits;
  /** Per vertex: the first vertex at the same position within 1 nanometre (weldMap). */
  weldMap(P: Float64Array): Uint32Array;
  /** Skins into `out` (whole-mesh length); vertices not listed keep their values. */
  skin(a: SkinArgs, out: Float64Array): void;
  /**
   * The grip search's cost on one finger or thumb chain (layout: native/kernels/src/grip.rs);
   * writes the finger's over term to `s[0]`.
   */
  gripCost(s: Float64Array): number;
  /**
   * The occlusion bake's rays (layout: native/kernels/src/occl.rs): per texel of `frames`
   * (14 numbers each), the rays of `dirs` that hit nothing in the tree within `dist`, into
   * `open`. Native runs on `threads` threads (default `kernelThreads()`); WASM on one.
   */
  occlusion(
    bvh: OcclusionTree,
    frames: Float64Array,
    dirs: Float64Array,
    dist: number,
    open: Uint32Array,
    threads?: number,
  ): void;
}

/** The ray tree as `surface/bvh.ts` hands it over (`Bvh.data()`). */
export interface OcclusionTree {
  box: Float64Array;
  node: Int32Array;
  tv: Float64Array;
}

/** Threads for native kernels: AGENT_ART_THREADS, else the machine's parallelism. */
export function kernelThreads(): number {
  const env = Number(process.env.AGENT_ART_THREADS);
  if (Number.isInteger(env) && env >= 1) return env;
  return Math.max(1, os.availableParallelism());
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** The folders searched for the binaries, in order. */
export function nativeDirs(): string[] {
  const env = process.env.AGENT_ART_NATIVE_DIR;
  if (env) return [env];
  // sources: src/core3d/backends -> <root>/dist/native; bundle: dist/main.js -> dist/native
  const fromSources = path.join(here, "..", "..", "..", "dist", "native");
  const fromBundle = path.join(here, "native");
  return [fromSources, fromBundle];
}

/** The addon file's platform part, as napi-rs names it (win32-x64-msvc, linux-x64-gnu, ...). */
export function platformTag(): string {
  const { platform, arch } = process;
  if (platform === "win32") return `win32-${arch}-msvc`;
  if (platform === "linux") {
    const header = (
      process.report?.getReport() as
        { header?: { glibcVersionRuntime?: string } } | undefined
    )?.header;
    return `linux-${arch}-${header?.glibcVersionRuntime ? "gnu" : "musl"}`;
  }
  return `${platform}-${arch}`;
}

const find = (file: string): string | null => {
  for (const d of nativeDirs()) {
    const p = path.join(d, file);
    if (fs.existsSync(p)) return p;
  }
  return null;
};

const hits = (n: number): CrossHits => ({
  count: 0,
  pairs: new Uint32Array(n * 2),
  coplanar: new Uint8Array(n),
  at: new Float64Array(n * 3),
});

const trim = (h: CrossHits, count: number): CrossHits => ({
  count,
  pairs: h.pairs.subarray(0, count * 2),
  coplanar: h.coplanar.subarray(0, count),
  at: h.at.subarray(0, count * 3),
});

interface NativeAddon {
  abi(): number;
  weldMap(p: Float64Array, out: Uint32Array): void;
  crossings(
    p: Float64Array,
    t: Uint32Array,
    weld: Uint32Array,
    pairs: Uint32Array,
    coplanar: Uint8Array,
    at: Float64Array,
  ): number;
  crossingsTwo(
    pa: Float64Array,
    ta: Uint32Array,
    pb: Float64Array,
    tb: Uint32Array,
    pairs: Uint32Array,
    coplanar: Uint8Array,
    at: Float64Array,
  ): number;
  skin(
    rest: Float64Array,
    offsets: Float64Array,
    weights: Float64Array,
    joints: Int16Array,
    shares: Float64Array,
    boneQ: Float64Array,
    boneT: Float64Array,
    verts: Uint32Array,
    all: boolean,
    out: Float64Array,
  ): void;
  gripCost(s: Float64Array): number;
  occlusion(
    box: Float64Array,
    node: Int32Array,
    tv: Float64Array,
    frames: Float64Array,
    dirs: Float64Array,
    dist: number,
    threads: number,
    open: Uint32Array,
  ): void;
}

const EMPTY_U32 = new Uint32Array(0);

function loadNative(): Kernels {
  const file = find(`kernels.${platformTag()}.node`);
  if (!file)
    throw new Error(`no native kernel file kernels.${platformTag()}.node`);
  // a computed path through createRequire: bundlers leave it as written
  const req = createRequire(import.meta.url);
  const addon = req(file) as NativeAddon;
  const abi = addon.abi();
  if (abi !== KERNEL_ABI)
    throw new Error(
      `native kernel file ${file} has interface ${abi}, expected ${KERNEL_ABI}`,
    );
  return {
    mode: "native",
    crossings(P, T, weld) {
      const h = hits(T.length / 3);
      const n = addon.crossings(
        P,
        T,
        weld ?? EMPTY_U32,
        h.pairs,
        h.coplanar,
        h.at,
      );
      return trim(h, n);
    },
    crossingsTwo(PA, TA, PB, TB) {
      const h = hits((TA.length + TB.length) / 3);
      const n = addon.crossingsTwo(PA, TA, PB, TB, h.pairs, h.coplanar, h.at);
      return trim(h, n);
    },
    weldMap(P) {
      const out = new Uint32Array(P.length / 3);
      addon.weldMap(P, out);
      return out;
    },
    skin(a, out) {
      addon.skin(
        a.rest,
        a.offsets,
        a.weights,
        a.joints,
        a.shares,
        a.boneQ,
        a.boneT,
        a.verts ?? EMPTY_U32,
        a.verts === null,
        out,
      );
    },
    gripCost: (s) => addon.gripCost(s),
    occlusion(t, frames, dirs, dist, open, threads) {
      if (open.length * 14 !== frames.length)
        throw new Error(
          `occlusion: ${frames.length} frame numbers for ${open.length} texels`,
        );
      addon.occlusion(
        t.box,
        t.node,
        t.tv,
        frames,
        dirs,
        dist,
        threads ?? kernelThreads(),
        open,
      );
    },
  };
}

interface WasmExports {
  memory: WebAssembly.Memory;
  abi(): number;
  alloc(bytes: number): number;
  free(ptr: number, bytes: number): void;
  weld_map(p: number, np: number, out: number): void;
  crossings(
    p: number,
    np: number,
    t: number,
    nt: number,
    w: number,
    nw: number,
    pairs: number,
    cop: number,
    at: number,
  ): number;
  crossings_two(
    pa: number,
    npa: number,
    ta: number,
    nta: number,
    pb: number,
    npb: number,
    tb: number,
    ntb: number,
    pairs: number,
    cop: number,
    at: number,
  ): number;
  skin(...args: number[]): void;
  grip_cost(s: number, ns: number): number;
  occlusion(...args: number[]): void;
}

type Typed = Float64Array | Uint32Array | Uint8Array | Int16Array | Int32Array;
type TypedCtor = {
  new (b: ArrayBufferLike, o: number, n: number): Typed;
  BYTES_PER_ELEMENT: number;
};

function loadWasm(): Kernels {
  const file = find("kernels.wasm");
  if (!file) throw new Error("no WASM kernel file kernels.wasm");
  const mod = new WebAssembly.Module(fs.readFileSync(file));
  const x = new WebAssembly.Instance(mod, {}).exports as unknown as WasmExports;
  const abi = x.abi();
  if (abi !== KERNEL_ABI)
    throw new Error(
      `WASM kernel file ${file} has interface ${abi}, expected ${KERNEL_ABI}`,
    );

  let gripPtr = 0,
    gripCap = 0;
  /** Runs `fn` with blocks allocated for each array: inputs copied in, outputs copied out. */
  const call = <R>(
    inputs: Typed[],
    outputs: Typed[],
    fn: (inPtr: number[], outPtr: number[]) => R,
  ): R => {
    const all = [...inputs, ...outputs];
    const bytes = all.map((a) => a.byteLength);
    const ptrs = bytes.map((b) => x.alloc(b));
    try {
      if (ptrs.some((p) => p === 0))
        throw new Error("WASM kernel memory is full");
      // views are made after every allocation: growing the memory detaches older ones
      inputs.forEach((a, i) => {
        const C = a.constructor as unknown as TypedCtor;
        new C(x.memory.buffer, ptrs[i], a.length).set(a as never);
      });
      const r = fn(ptrs.slice(0, inputs.length), ptrs.slice(inputs.length));
      outputs.forEach((a, i) => {
        const C = a.constructor as unknown as TypedCtor;
        a.set(
          new C(x.memory.buffer, ptrs[inputs.length + i], a.length) as never,
        );
      });
      return r;
    } finally {
      ptrs.forEach((p, i) => {
        if (p !== 0) x.free(p, bytes[i]);
      });
    }
  };

  return {
    mode: "wasm",
    crossings(P, T, weld) {
      const h = hits(T.length / 3);
      const w = weld ?? EMPTY_U32;
      const n = call(
        [P, T, w],
        [h.pairs, h.coplanar, h.at],
        ([p, t, wp], [a, b, c]) =>
          x.crossings(p, P.length, t, T.length, wp, w.length, a, b, c),
      );
      return trim(h, n);
    },
    crossingsTwo(PA, TA, PB, TB) {
      const h = hits((TA.length + TB.length) / 3);
      const n = call(
        [PA, TA, PB, TB],
        [h.pairs, h.coplanar, h.at],
        ([pa, ta, pb, tb], [a, b, c]) =>
          x.crossings_two(
            pa,
            PA.length,
            ta,
            TA.length,
            pb,
            PB.length,
            tb,
            TB.length,
            a,
            b,
            c,
          ),
      );
      return trim(h, n);
    },
    weldMap(P) {
      const out = new Uint32Array(P.length / 3);
      call([P], [out], ([p], [o]) => x.weld_map(p, P.length, o));
      return out;
    },
    skin(a, out) {
      const verts = a.verts ?? EMPTY_U32;
      // `out` is an input too: vertices not listed keep their values
      call(
        [
          a.rest,
          a.offsets,
          a.weights,
          a.joints,
          a.shares,
          a.boneQ,
          a.boneT,
          verts,
        ],
        [out],
        ([r, o, w, j, s, q, t, v], [res]) => {
          new Float64Array(x.memory.buffer, res, out.length).set(out);
          x.skin(
            r,
            a.rest.length,
            o,
            a.offsets.length,
            w,
            a.weights.length,
            j,
            s,
            q,
            t,
            a.boneQ.length / 4,
            v,
            verts.length,
            a.verts === null ? 1 : 0,
            res,
          );
        },
      );
    },
    gripCost(s) {
      // one block kept for the process (a search calls this thousands of times)
      if (gripCap < s.length) {
        if (gripPtr) x.free(gripPtr, 8 * gripCap);
        gripCap = Math.max(256, 2 * s.length);
        gripPtr = x.alloc(8 * gripCap);
        if (!gripPtr) throw new Error("WASM kernel memory is full");
      }
      new Float64Array(x.memory.buffer, gripPtr, s.length).set(s);
      const c = x.grip_cost(gripPtr, s.length);
      s[0] = new Float64Array(x.memory.buffer, gripPtr, 1)[0];
      return c;
    },
    occlusion(t, frames, dirs, dist, open) {
      if (open.length * 14 !== frames.length)
        throw new Error(
          `occlusion: ${frames.length} frame numbers for ${open.length} texels`,
        );
      call(
        [t.box, t.node, t.tv, frames, dirs],
        [open],
        ([b, n, v, f, d], [o]) =>
          x.occlusion(
            b,
            t.box.length,
            n,
            t.node.length,
            v,
            t.tv.length,
            f,
            frames.length,
            d,
            dirs.length,
            dist,
            o,
          ),
      );
    },
  };
}

let cached: { k: Kernels | null; note: string } | undefined;
let forced: Kernels | null | undefined;

/** Loads one mode now (no cache): the kernels, or the reason it failed. */
export function loadKernels(mode: "native" | "wasm"): Kernels | string {
  try {
    return mode === "native" ? loadNative() : loadWasm();
  } catch (e) {
    return (e as Error).message;
  }
}

function choose(): { k: Kernels | null; note: string } {
  const want = (process.env.AGENT_ART_KERNELS ?? "").trim().toLowerCase();
  if (want === "js") return { k: null, note: "js (forced)" };
  if (want === "native" || want === "wasm") {
    const k = loadKernels(want);
    if (typeof k === "string")
      throw new Error(`AGENT_ART_KERNELS=${want}: ${k}`);
    return { k, note: `${want} (forced)` };
  }
  if (want)
    throw new Error(`AGENT_ART_KERNELS=${want}: use native, wasm or js`);
  const notes: string[] = [];
  for (const mode of ["native", "wasm"] as const) {
    const k = loadKernels(mode);
    if (typeof k !== "string") return { k, note: [mode, ...notes].join("; ") };
    notes.push(`${mode}: ${k}`);
  }
  return { k: null, note: ["js", ...notes].join("; ") };
}

/** The kernels this process uses (native, else WASM), or null for the TypeScript path. */
export function kernels(): Kernels | null {
  if (forced !== undefined) return forced;
  cached ??= choose();
  return cached.k;
}

/** Which mode runs and why the faster ones did not load. */
export function kernelStatus(): { mode: KernelMode; note: string } {
  if (forced !== undefined)
    return { mode: forced?.mode ?? "js", note: "set by useKernels" };
  cached ??= choose();
  return { mode: cached.k?.mode ?? "js", note: cached.note };
}

/**
 * Differential tests only: run the callers on these kernels (null: TypeScript); undefined goes
 * back to the process choice. Returns the previous setting.
 */
export function useKernels(
  k: Kernels | null | undefined,
): Kernels | null | undefined {
  const prev = forced;
  forced = k;
  return prev;
}
