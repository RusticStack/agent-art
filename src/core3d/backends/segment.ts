// Picture models backend: the only file that talks to the model runtime (@huggingface/transformers
// on onnxruntime-node). Two families behind one interface:
//   cut-out: a matting model, no prompt, soft alpha of every salient object (BiRefNet, MIT);
//   part:    a promptable segmentation model, box and/or inside / outside points (SAM 2.1 large, Apache-2.0).
// Model files are fetched by `agent-art setup 3d` into <home>/setup3d/models and never downloaded here.
// Each model loads on first use, on the graphics card when the runtime has one (DirectML on Windows),
// else on the processor, and is unloaded by close(). Tests pass a stand-in (`standIn`) and need no weights.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

export const SETUP_HINT = "agent-art setup 3d";

/** Interleaved 8-bit RGB (or grey) pixels. Same shape as the picture backend's raster. */
export type ModelRaster = {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
};

export type Device = "cpu" | "dml";

/** One model file set as the setup step lays it out under <home>/setup3d/models. */
export type ModelSpec = {
  family: "cutout" | "part";
  /** Short name used in replies and in "made by: model <name>". */
  name: string;
  /** Folder under models/, as <owner>/<repo> of its public source. */
  id: string;
  files: { path: string; bytes: number }[];
  licence: string;
  /** Devices to try, in order. */
  devices: Device[];
};

/** The model files this backend needs (src/setup3d.json lists the same files with their hashes). */
export const MODELS: Record<"cutout" | "part", ModelSpec> = {
  cutout: {
    family: "cutout",
    name: "birefnet",
    id: "onnx-community/BiRefNet-ONNX",
    files: [
      { path: "config.json", bytes: 0 },
      { path: "preprocessor_config.json", bytes: 0 },
      { path: "onnx/model.onnx", bytes: 972666916 },
    ],
    licence: "MIT",
    // on the graphics card here it ran no faster and took 14 GB (P0.7a); the processor is the default
    devices: ["cpu"],
  },
  part: {
    family: "part",
    name: "sam2.1-large",
    id: "onnx-community/sam2.1-hiera-large-ONNX",
    files: [
      { path: "config.json", bytes: 0 },
      { path: "preprocessor_config.json", bytes: 0 },
      { path: "processor_config.json", bytes: 0 },
      { path: "onnx/vision_encoder.onnx", bytes: 1350487 },
      { path: "onnx/vision_encoder.onnx_data", bytes: 888587456 },
      { path: "onnx/prompt_encoder_mask_decoder.onnx", bytes: 213114 },
      { path: "onnx/prompt_encoder_mask_decoder.onnx_data", bytes: 20958208 },
    ],
    licence: "Apache-2.0",
    devices: ["dml", "cpu"],
  },
};

/** A part prompt in the picture's (or crop's) own pixels. */
export type PartPrompt = {
  box?: [number, number, number, number];
  /** [x, y, 1] inside, [x, y, 0] outside. */
  points?: [number, number, number][];
};

export type CutoutResult = {
  /** Soft alpha 0..255, width x height of the input. */
  alpha: Uint8Array;
  ms: number;
};

export type PartResult = {
  /** 0 or 255 per pixel, width x height of the encoded picture. */
  mask: Uint8Array;
  /** The model's own estimate of the mask's overlap with the truth (0..1). */
  score: number;
  ms: number;
};

/** What the reference service needs from the models. A stand-in implements the same. */
export interface PictureModelSet {
  cutout(r: ModelRaster): Promise<CutoutResult & ModelRun>;
  /** Encode once per key (picture and crop); later prompts on the same key reuse it. */
  part(
    key: string,
    r: ModelRaster,
    p: PartPrompt,
  ): Promise<PartResult & ModelRun>;
  close(): Promise<void>;
}

/** How a run went: which model, on which device, load and encode times (0 when reused). */
export type ModelRun = {
  model: string;
  device: Device | "stand-in";
  loadMs: number;
  encodeMs: number;
};

export type Importer = (name: string) => Promise<any>;

// The runtime is optional (fetched by setup). The type check reads the small local declaration in
// transformers.d.ts instead of the package, so it passes without it; at run time a missing package
// rejects here and runtime() turns that into the error naming the setup step.
// The library is named literally so the zone import rules can read it.
export const RUNTIME = "@huggingface/transformers";
const defaultImporter: Importer = (name) => {
  if (name === RUNTIME) return import("@huggingface/transformers");
  return Promise.reject(
    new Error(`segment backend: unknown library "${name}"`),
  );
};

/** The model runtime, or an error naming the setup step when it is not installed. */
export async function loadRuntime(
  importer: Importer = defaultImporter,
): Promise<any> {
  try {
    return await importer(RUNTIME);
  } catch (e) {
    throw new Error(
      `the model runtime (${RUNTIME}) is not installed. Run \`${SETUP_HINT}\`, then retry. Cause: ${String((e as Error)?.message ?? e).slice(0, 160)}`,
    );
  }
}

/** <home>/setup3d/models, home from the option, else AGENT_ART_HOME, else ~/.agent-art. */
export function modelsDir(home?: string): string {
  const h =
    home ?? process.env.AGENT_ART_HOME ?? path.join(os.homedir(), ".agent-art");
  return path.join(path.resolve(h), "setup3d", "models");
}

/** Files of a model that are not in place (empty when all are there). */
export function missingFiles(spec: ModelSpec, dir: string): string[] {
  return spec.files
    .filter((f) => {
      const p = path.join(dir, ...spec.id.split("/"), ...f.path.split("/"));
      try {
        const s = fs.statSync(p);
        return !s.isFile() || (f.bytes > 0 && s.size !== f.bytes);
      } catch {
        return true;
      }
    })
    .map((f) => `${spec.id}/${f.path}`);
}

function missingError(spec: ModelSpec, dir: string, files: string[]): Error {
  return new Error(
    `the ${spec.family} model (${spec.name}) is not set up: ${files.length} file(s) missing in ${dir}, e.g. ${files[0]}. Run \`${SETUP_HINT} picture\` (it fetches the picture models), then retry.`,
  );
}

type Loaded = {
  device: Device;
  loadMs: number;
  model: any;
  processor: any;
};

export type ModelOptions = {
  home?: string;
  importer?: Importer;
  /** Force one device for every model (default: each model's own order). */
  device?: Device;
  /** Log lines (device fallbacks). */
  log?: (s: string) => void;
};

/** The real models, loaded on first use. */
export function pictureModels(opt: ModelOptions = {}): PictureModelSet {
  const dir = modelsDir(opt.home);
  const importer = opt.importer ?? defaultImporter;
  const log = opt.log ?? (() => {});
  let lib: any = null;
  const loaded = new Map<string, Promise<Loaded>>();
  const encoded = new Map<string, { emb: any; image: any; ms: number }>();

  async function runtime(): Promise<any> {
    if (lib) return lib;
    lib = await loadRuntime(importer);
    lib.env.allowRemoteModels = false;
    lib.env.allowLocalModels = true;
    lib.env.localModelPath = dir.replace(/\\/g, "/") + "/";
    return lib;
  }

  function load(spec: ModelSpec): Promise<Loaded> {
    let p = loaded.get(spec.family);
    if (p) return p;
    p = (async () => {
      const miss = missingFiles(spec, dir);
      if (miss.length) throw missingError(spec, dir, miss);
      const T = await runtime();
      const Model = spec.family === "part" ? T.Sam2Model : T.AutoModel;
      const devices = opt.device ? [opt.device] : spec.devices;
      let last: unknown = null;
      for (const device of devices) {
        const t = performance.now();
        try {
          const model = await Model.from_pretrained(spec.id, {
            dtype: "fp32",
            device,
          });
          const processor = await T.AutoProcessor.from_pretrained(spec.id);
          return {
            device,
            loadMs: Math.round(performance.now() - t),
            model,
            processor,
          };
        } catch (e) {
          last = e;
          log(
            `${spec.name}: ${device} failed (${String((e as Error)?.message ?? e).slice(0, 120)}); trying the next device`,
          );
        }
      }
      throw new Error(
        `the ${spec.family} model (${spec.name}) did not load on ${devices.join(" or ")}: ${String((last as Error)?.message ?? last).slice(0, 200)}`,
      );
    })();
    loaded.set(spec.family, p);
    p.catch(() => loaded.delete(spec.family));
    return p;
  }

  function rawImage(T: any, r: ModelRaster): any {
    return new T.RawImage(
      new Uint8ClampedArray(r.data.buffer, r.data.byteOffset, r.data.length),
      r.width,
      r.height,
      r.channels,
    );
  }

  return {
    async cutout(r) {
      const spec = MODELS.cutout;
      const first = !loaded.has(spec.family);
      const L = await load(spec);
      const T = await runtime();
      const t = performance.now();
      const image = rawImage(T, r);
      const { pixel_values } = await L.processor(image);
      const inputName = L.model.sessions.model.inputNames[0];
      const out = await L.model({ [inputName]: pixel_values });
      const tensor = Object.values(out).at(-1) as any;
      const d = tensor.dims as number[];
      const h = d[d.length - 2];
      const w = d[d.length - 1];
      const raw = tensor.data as ArrayLike<number>;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < w * h; i++) {
        const v = Number(raw[i]);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const logits = lo < -0.01 || hi > 1.01;
      const small = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) {
        const v = Number(raw[i]);
        small[i] = logits ? 1 / (1 + Math.exp(-v)) : v;
      }
      const alpha = resizeBilinear(small, w, h, r.width, r.height);
      return {
        alpha,
        ms: Math.round(performance.now() - t),
        model: spec.name,
        device: L.device,
        loadMs: first ? L.loadMs : 0,
        encodeMs: 0,
      };
    },
    async part(key, r, p) {
      const spec = MODELS.part;
      const first = !loaded.has(spec.family);
      const L = await load(spec);
      const T = await runtime();
      let enc = encoded.get(key);
      let encodeMs = 0;
      if (!enc) {
        const t = performance.now();
        const image = rawImage(T, r);
        const base = await L.processor(image);
        const emb = await L.model.get_image_embeddings(base);
        encodeMs = Math.round(performance.now() - t);
        enc = { emb, image, ms: encodeMs };
        encoded.clear(); // one picture's features held at a time (about 100 MB)
        encoded.set(key, enc);
      }
      const t = performance.now();
      const opts: Record<string, unknown> = {};
      if (p.box) opts.input_boxes = [[p.box]];
      const pts = p.points ?? [];
      if (pts.length) {
        opts.input_points = [[pts.map((q) => [q[0], q[1]])]];
        opts.input_labels = [[pts.map((q) => q[2])]];
      }
      const inputs = await L.processor(enc.image, opts);
      const out = await L.model({ ...inputs, ...enc.emb });
      const masks = await L.processor.post_process_masks(
        out.pred_masks,
        inputs.original_sizes,
        inputs.reshaped_input_sizes,
      );
      const m = masks[0];
      const [, n, H, W] = m.dims as number[];
      const sc = Array.from(out.iou_scores.data as ArrayLike<number>).map(
        Number,
      );
      let best = 0;
      for (let i = 1; i < n; i++) if (sc[i] > sc[best]) best = i;
      const mask = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++)
        mask[i] = m.data[best * H * W + i] ? 255 : 0;
      return {
        mask,
        score: sc[best],
        ms: Math.round(performance.now() - t),
        model: spec.name,
        device: L.device,
        loadMs: first ? L.loadMs : 0,
        encodeMs,
      };
    },
    async close() {
      for (const p of loaded.values()) {
        try {
          const L = await p;
          await L.model?.dispose?.();
        } catch {
          /* a model that failed to load holds nothing */
        }
      }
      loaded.clear();
      encoded.clear();
    },
  };
}

/** Bilinear resize of a 0..1 field to 0..255 bytes. */
export function resizeBilinear(
  src: Float32Array,
  w: number,
  h: number,
  W: number,
  H: number,
): Uint8Array {
  const out = new Uint8Array(W * H);
  const sx = w / W;
  const sy = h / H;
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(h - 1, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, Math.min(w - 1, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(w - 1, x0 + 1);
      const tx = fx - x0;
      const v =
        (src[y0 * w + x0] * (1 - tx) + src[y0 * w + x1] * tx) * (1 - ty) +
        (src[y1 * w + x0] * (1 - tx) + src[y1 * w + x1] * tx) * ty;
      out[y * W + x] = Math.round(255 * Math.max(0, Math.min(1, v)));
    }
  }
  return out;
}

/**
 * A stand-in for tests: the cut-out is `cut(r)` (default: pixels darker or lighter than the
 * border colour by over 40 levels), a part is `part(r, p)` (default: the cut-out inside the box,
 * or the connected region under the first inside point). No weights, no runtime.
 */
export function standIn(
  o: {
    cut?: (r: ModelRaster) => Uint8Array;
    part?: (r: ModelRaster, p: PartPrompt) => Uint8Array;
  } = {},
): PictureModelSet & { calls: string[] } {
  const calls: string[] = [];
  const seen = new Set<string>();
  const cut = o.cut ?? contrastCut;
  return {
    calls,
    async cutout(r) {
      calls.push(`cutout ${r.width}x${r.height}`);
      return {
        alpha: cut(r),
        ms: 0,
        model: "stand-in",
        device: "stand-in",
        loadMs: 0,
        encodeMs: 0,
      };
    },
    async part(key, r, p) {
      calls.push(`part ${key}`);
      const enc = !seen.has(key);
      seen.add(key);
      const mask = o.part ? o.part(r, p) : defaultPart(r, p, cut(r));
      return {
        mask,
        score: 0.9,
        ms: 0,
        model: "stand-in",
        device: "stand-in",
        loadMs: 0,
        encodeMs: enc ? 1 : 0,
      };
    },
    async close() {
      calls.push("close");
    },
  };
}

function grey(r: ModelRaster, i: number): number {
  const c = r.channels;
  if (c < 3) return r.data[i * c];
  return (
    0.299 * r.data[i * c] +
    0.587 * r.data[i * c + 1] +
    0.114 * r.data[i * c + 2]
  );
}

function contrastCut(r: ModelRaster): Uint8Array {
  const { width: w, height: h } = r;
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(grey(r, x), grey(r, (h - 1) * w + x));
  for (let y = 0; y < h; y++)
    border.push(grey(r, y * w), grey(r, y * w + w - 1));
  border.sort((a, b) => a - b);
  const bg = border[border.length >> 1];
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++)
    out[i] = Math.abs(grey(r, i) - bg) > 40 ? 255 : 0;
  return out;
}

function defaultPart(
  r: ModelRaster,
  p: PartPrompt,
  cut: Uint8Array,
): Uint8Array {
  const { width: w, height: h } = r;
  const out = new Uint8Array(w * h);
  if (p.box) {
    const [x0, y0, x1, y1] = p.box.map(Math.round);
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x++)
        out[y * w + x] = cut[y * w + x];
    return out;
  }
  const seed = (p.points ?? []).find((q) => q[2] === 1);
  if (!seed) return out;
  // flood the region of similar grey round the point
  const s = Math.round(seed[1]) * w + Math.round(seed[0]);
  const g0 = grey(r, s);
  const stack = [s];
  out[s] = 255;
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % w;
    const y = (i / w) | 0;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const X = x + dx;
      const Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const j = Y * w + X;
      if (out[j] || Math.abs(grey(r, j) - g0) > 30) continue;
      out[j] = 255;
      stack.push(j);
    }
  }
  return out;
}
